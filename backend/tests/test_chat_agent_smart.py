"""The bot's smart path: real matches, honest ambiguity, and read access.

The cottage-cheese bug in one line: "קופסת קוטג' 5 אחוז" has to resolve to the
5% product (97 kcal/100g), not to the generic "קופסת קוטג'" and never to a
product the model invented.
"""
from __future__ import annotations

import asyncio
import datetime
import uuid

import pytest
from fastapi.testclient import TestClient

from app.db.database import SessionLocal
from app.main import create_app
from app.services import chat_agent as agent
from app.services import nutrition_lookup
from app.services import user_data_store as store

client = TestClient(create_app(), raise_server_exceptions=True)
TODAY = datetime.date(2026, 12, 29)


def _new_user() -> str:
    tag = uuid.uuid4().hex[:8]
    response = client.post(
        "/auth/register",
        json={
            "email": f"{tag}@smart.example.com",
            "username": f"sm{tag}",
            "password": "Secure!Pass1",
        },
    )
    assert response.status_code == 201, response.text
    token = response.json()["access_token"]
    me = client.get("/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert me.status_code == 200, me.text
    return me.json()["id"]


def _run(coro):
    return asyncio.run(coro)


def _no_off(monkeypatch):
    async def _empty(name: str, limit: int = 2):
        return []

    monkeypatch.setattr(nutrition_lookup, "_openfoodfacts_candidates", _empty)


# ---------------------------------------------------------------------------
# Matching
# ---------------------------------------------------------------------------


def test_packaging_words_and_percent_still_find_the_exact_product() -> None:
    user_id = _new_user()
    with SessionLocal() as db:
        result = _run(agent._tool_lookup_food(
            db, user_id, {"name": "קופסת קוטג' 5 אחוז", "grams": 250}, TODAY
        ))

    assert result["found"] is True
    assert result["exact"] is True
    assert result["needs_choice"] is False
    top = result["candidates"][0]
    assert "5%" in top["name"]
    assert top["per_100g"]["calories"] == pytest.approx(97, abs=1)
    assert top["for_portion"]["calories"] == pytest.approx(242.5, abs=2.5)


def test_a_bare_product_name_returns_options_instead_of_a_silent_pick(monkeypatch) -> None:
    _no_off(monkeypatch)
    user_id = _new_user()
    with SessionLocal() as db:
        result = _run(agent._tool_lookup_food(db, user_id, {"name": "קוטג"}, TODAY))

    assert result["found"] is True
    assert result["needs_choice"] is True
    assert len(result["candidates"]) >= 2
    assert "הצג 2-3 אפשרויות" in result["instruction"]
    calories = {round(candidate["per_100g"]["calories"]) for candidate in result["candidates"]}
    assert len(calories) >= 2


# ---------------------------------------------------------------------------
# Logging keeps his words and refuses invented numbers
# ---------------------------------------------------------------------------


def test_log_meal_keeps_the_users_words_and_records_the_matched_product() -> None:
    user_id = _new_user()
    with SessionLocal() as db:
        _run(agent._tool_lookup_food(db, user_id, {"name": "קופסת קוטג' 5 אחוז", "grams": 250}, TODAY))
        result = _run(agent._tool_log_meal(
            db,
            user_id,
            {
                "said": "קופסת קוטג' 5 אחוז",
                "source": "lookup",
                "matched": "קוטג׳ 5%",
                "grams": 250,
                "portion": "250 גרם",
                "calories": 242.5,
                "protein": 25.3,
                "carbohydrates": 4.0,
                "fat": 12.5,
            },
            TODAY,
        ))
        tracker = store.get_today_tracker(db, user_id, TODAY)

    assert result["ok"] is True
    entry = tracker["entries"][0]
    assert entry["name"] == "קופסת קוטג' 5 אחוז (250 גרם)"
    assert entry["matched"] == "קוטג׳ 5%"
    assert entry["calories"] == pytest.approx(242.5)


def test_log_meal_rejects_numbers_that_did_not_come_from_the_lookup() -> None:
    user_id = _new_user()
    with SessionLocal() as db:
        _run(agent._tool_lookup_food(db, user_id, {"name": "קופסת קוטג' 5 אחוז", "grams": 250}, TODAY))
        result = _run(agent._tool_log_meal(
            db,
            user_id,
            {"said": "קופסת קוטג' 5 אחוז", "source": "lookup", "grams": 250, "calories": 150},
            TODAY,
        ))
        tracker = store.get_today_tracker(db, user_id, TODAY)

    assert result["ok"] is False
    assert result["error"] == "values_not_from_lookup"
    assert tracker["entries"] == []


def test_log_meal_without_a_source_is_refused() -> None:
    user_id = _new_user()
    with SessionLocal() as db:
        result = _run(agent._tool_log_meal(db, user_id, {"said": "תפוח", "calories": 95}, TODAY))
    assert result["ok"] is False
    assert result["error"] == "missing_source"


def test_a_logged_entry_can_be_corrected_and_removed() -> None:
    user_id = _new_user()
    with SessionLocal() as db:
        _run(agent._tool_log_meal(
            db, user_id, {"said": "קוטג'", "source": "user", "calories": 150, "protein": 10}, TODAY
        ))
        edited = _run(agent._tool_edit_entry(db, user_id, {"match": "קוטג", "calories": 242.5}, TODAY))
        after_edit = store.get_today_tracker(db, user_id, TODAY)
        removed = _run(agent._tool_delete_entry(db, user_id, {"match": "קוטג"}, TODAY))
        after_delete = store.get_today_tracker(db, user_id, TODAY)

    assert edited["ok"] is True
    assert after_edit["entries"][0]["calories"] == pytest.approx(242.5)
    assert removed["ok"] is True
    assert after_delete["entries"] == []


# ---------------------------------------------------------------------------
# Read access to the rest of the app
# ---------------------------------------------------------------------------


def test_workout_logged_from_dictation_reads_back_as_the_last_session() -> None:
    user_id = _new_user()
    with SessionLocal() as db:
        result = _run(agent._tool_log_workout(
            db,
            user_id,
            {
                "name": "אימון גוף מלא",
                "exercises": [
                    {
                        "name": "לחיצת חזה כנגד מוט בשכיבה",
                        "muscle": "חזה",
                        "sets": [
                            {"weightKg": 60, "reps": 10},
                            {"weightKg": 60, "reps": 9},
                            {"weightKg": 60, "reps": 8},
                        ],
                    },
                    {"name": "סקוואט כנגד מוט", "sets": [{"weightKg": 80, "reps": 8}]},
                ],
            },
            TODAY,
        ))
        summary = _run(agent._tool_workout_summary(db, user_id, {}, TODAY))

    assert result["ok"] is True
    assert result["sessionsLast7Days"] == 1
    assert summary["has_data"] is True
    last = summary["lastSession"]
    assert last["date"] == TODAY.isoformat()
    assert last["exercises"][0]["name"] == "לחיצת חזה כנגד מוט בשכיבה"
    assert last["exercises"][0]["sets"][0] == {"weightKg": 60.0, "reps": 10, "failed": False}


def test_body_stats_reads_the_body_bucket() -> None:
    user_id = _new_user()
    with SessionLocal() as db:
        store.write_bucket(db, user_id, store.BODY_KEY, {
            "heightCm": 180,
            "startWeightKg": 88,
            "currentWeightKg": 84.5,
            "goalWeightKg": 80,
            "goal": "lose",
            "log": [
                {"date": "2026-12-20", "weightKg": 85.5},
                {"date": "2026-12-27", "weightKg": 84.5},
            ],
        })
        stats = _run(agent._tool_body_stats(db, user_id, {}, TODAY))

    assert stats["currentWeightKg"] == pytest.approx(84.5)
    assert stats["bmi"] == pytest.approx(26.1, abs=0.1)
    assert stats["changeSinceStartKg"] == pytest.approx(-3.5)
    assert stats["changeInRecent"] == pytest.approx(-1.0)
    assert stats["toGoalKg"] == pytest.approx(4.5)


def test_today_totals_carries_targets_water_and_vitamins() -> None:
    user_id = _new_user()
    with SessionLocal() as db:
        _run(agent._tool_log_meal(
            db,
            user_id,
            {"said": "קוטג'", "source": "user", "calories": 242.5, "protein": 25.3,
             "carbohydrates": 4, "fat": 12.5},
            TODAY,
        ))
        store.write_bucket(db, user_id, store.SETTINGS_KEY, {"macroTargets": {"protein": 150, "carbs": 200, "fat": 60}})
        store.write_bucket(db, user_id, store.WATER_KEY, {"date": TODAY.isoformat(), "goalMl": 3000,
                                                          "entries": [{"addedAt": 1, "amountMl": 500}]})
        store.write_bucket(db, user_id, store.VITAMINS_CONFIG_KEY, [{"id": "v1", "name": "ויטמין D"}])
        store.write_bucket(db, user_id, store.VITAMINS_LOG_KEY, [{"date": TODAY.isoformat(), "taken": ["v1"]}])

        totals = _run(agent._tool_today_totals(db, user_id, {}, TODAY))

    assert totals["macroTargets"]["protein"] == 150
    assert totals["macroRemaining"]["protein"] == pytest.approx(124.7)
    assert totals["water"]["totalMl"] == 500
    assert totals["vitamins"]["taken"] == ["ויטמין D"]
    assert totals["eaten"][0]["name"] == "קוטג'"


def test_library_reads_saved_products() -> None:
    user_id = _new_user()
    with SessionLocal() as db:
        store.write_bucket(db, user_id, store.PRODUCTS_KEY, [
            {"name": "קוטג' 5% שלי", "calories": 97, "protein": 10, "servingUnit": "גרם",
             "per100g": {"calories": 97}},
        ])
        library = _run(agent._tool_library(db, user_id, {}, TODAY))

    assert library["count"] == 1
    assert library["products"][0]["name"] == "קוטג' 5% שלי"
