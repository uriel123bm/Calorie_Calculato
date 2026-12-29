"""Store + tool tests: the bot's writes land in the right user's buckets.

Every check uses two users, so a scoping bug shows up as a cross-user leak
rather than as a passing happy path.
"""
from __future__ import annotations

import asyncio
import datetime
import json
import uuid
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.core.config import settings
from app.db.database import SessionLocal
from app.db.models import User
from app.main import create_app
from app.services import user_data_store as store
from app.services import chat_agent as agent

client = TestClient(create_app(), raise_server_exceptions=True)


def _new_user() -> tuple[str, str]:
    """Create one user through the API and return (user_id, token)."""
    tag = uuid.uuid4().hex[:8]
    response = client.post(
        "/auth/register",
        json={
            "email": f"{tag}@wa-store.example.com",
            "username": f"s{tag}",
            "password": "Secure!Pass1",
        },
    )
    assert response.status_code == 201, response.text
    token = response.json()["access_token"]
    me = client.get("/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert me.status_code == 200, me.text
    return me.json()["id"], token


def _run(coro):
    """The repo's tests stay synchronous; async service calls run here."""
    return asyncio.run(coro)


def _user(user_id: str) -> User:
    with SessionLocal() as db:
        user = db.query(User).filter(User.id == user_id).first()
        assert user is not None
        return user


# ---------------------------------------------------------------------------
# Buckets
# ---------------------------------------------------------------------------


def test_entries_are_scoped_to_one_user() -> None:
    user_a, _ = _new_user()
    user_b, _ = _new_user()
    today = datetime.date(2026, 12, 27)

    with SessionLocal() as db:
        store.append_entry(
            db,
            user_a,
            store.build_entry(name="תפוח", calories=95, protein=0.5),
            today,
        )
        tracker_b = store.get_today_tracker(db, user_b, today)

    assert tracker_b["entries"] == []

    with SessionLocal() as db:
        tracker_a = store.get_today_tracker(db, user_a, today)
    assert [entry["name"] for entry in tracker_a["entries"]] == ["תפוח"]


def test_water_is_scoped_and_keeps_the_goal_on_a_new_day() -> None:
    user_a, _ = _new_user()
    user_b, _ = _new_user()
    yesterday = datetime.date(2026, 12, 26)
    today = datetime.date(2026, 12, 27)

    with SessionLocal() as db:
        store.add_water(db, user_a, 500, yesterday)
        store.write_bucket(
            db, user_a, store.WATER_KEY,
            {"date": yesterday.isoformat(), "entries": [], "goalMl": 2500},
        )
        state = store.add_water(db, user_a, 180, today)
        other = store.add_water(db, user_b, 300, today)

    assert state == {"date": today.isoformat(), "totalMl": 180, "goalMl": 2500}
    assert other["totalMl"] == 300


def test_day_rollover_archives_yesterday_into_history() -> None:
    user_id, _ = _new_user()
    yesterday = datetime.date(2026, 12, 26)
    today = datetime.date(2026, 12, 27)

    with SessionLocal() as db:
        store.append_entry(
            db, user_id, store.build_entry(name="ארוחת בוקר", calories=400), yesterday
        )
        tracker = store.ensure_today_tracker(db, user_id, today)
        history = store.read_bucket(db, user_id, store.HISTORY_KEY)

    assert tracker["date"] == today.isoformat()
    assert tracker["entries"] == []
    assert isinstance(history, list)
    assert [day["date"] for day in history] == [yesterday.isoformat()]
    assert history[0]["entries"][0]["name"] == "ארוחת בוקר"


def test_bot_written_tracker_is_accepted_by_the_sync_api() -> None:
    """The bot's blob must round-trip through /sync, i.e. look exactly like the app's."""
    user_id, token = _new_user()
    today = datetime.date(2026, 12, 27)

    with SessionLocal() as db:
        store.append_entry(
            db,
            user_id,
            store.build_entry(
                name="חביתה",
                calories=180,
                protein=12,
                carbohydrates=1,
                fat=13,
                lines=[{"name": "ביצה", "calories": 90, "protein": 6, "carbohydrates": 0.5, "fat": 6.5, "detail": "60 גרם"}],
            ),
            today,
        )

    synced = client.get("/sync", headers={"Authorization": f"Bearer {token}"})
    assert synced.status_code == 200, synced.text
    tracker = synced.json()["tracker"]
    assert tracker["date"] == today.isoformat()
    assert tracker["entries"][0]["name"] == "חביתה"
    assert tracker["entries"][0]["lines"][0]["detail"] == "60 גרם"

    # And a client push of the same blob keeps it.
    pushed = client.put(
        "/sync",
        json={"tracker": tracker},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert pushed.status_code == 200, pushed.text
    assert pushed.json()["tracker"]["entries"][0]["calories"] == 180


# ---------------------------------------------------------------------------
# Tools
# ---------------------------------------------------------------------------


def test_log_meal_refuses_to_write_without_numbers() -> None:
    user_id, _ = _new_user()
    today = datetime.date(2026, 12, 27)

    with SessionLocal() as db:
        result = _run(agent._tool_log_meal(db, user_id, {"said": "משהו", "source": "user"}, today))
        tracker = store.get_today_tracker(db, user_id, today)

    assert result["ok"] is False
    assert result["error"] == "no_nutrition"
    assert tracker["entries"] == []


def test_log_meal_sums_item_lines_and_reports_the_day() -> None:
    user_id, _ = _new_user()
    today = datetime.date(2026, 12, 27)

    with SessionLocal() as db:
        result = _run(agent._tool_log_meal(
            db,
            user_id,
            {
                "said": "כריך",
                "source": "user",
                "calories": 0,
                "items": [
                    {"name": "לחם", "grams": 60, "calories": 150, "protein": 5, "carbohydrates": 28, "fat": 1.5},
                    {"name": "גבינה", "grams": 30, "calories": 90, "protein": 6, "carbohydrates": 1, "fat": 7},
                ],
            },
            today,
        ))

    assert result["ok"] is True
    assert result["logged"]["calories"] == 240
    assert result["today"]["consumed"]["calories"] == 240
    assert result["today"]["remainingCalories"] == 1760


def test_log_meal_rejects_implausible_calories() -> None:
    user_id, _ = _new_user()
    with SessionLocal() as db:
        result = _run(agent._tool_log_meal(
            db, user_id, {"said": "x", "calories": 20_000, "source": "user"}, datetime.date(2026, 12, 27)
        ))
    assert result["ok"] is False
    assert result["error"] == "implausible_calories"


def test_lookup_food_uses_the_local_dataset() -> None:
    user_id, _ = _new_user()
    with SessionLocal() as db:
        result = _run(agent._tool_lookup_food(
            db, user_id, {"name": "ביצה", "grams": 120}, datetime.date(2026, 12, 27)
        ))

    assert result["found"] is True
    assert result["exact"] is True
    top = result["candidates"][0]
    assert top["source"] == "local"
    assert top["per_100g"]["calories"] > 0
    assert top["for_portion"]["calories"] == pytest.approx(top["per_100g"]["calories"] * 1.2, rel=0.02)


def test_lookup_food_reports_a_miss_instead_of_guessing(monkeypatch) -> None:
    user_id, _ = _new_user()

    async def _miss(name: str, limit: int = 3):
        return []

    monkeypatch.setattr(agent, "lookup_candidates", _miss)
    with SessionLocal() as db:
        result = _run(agent._tool_lookup_food(
            db, user_id, {"name": "משהו שלא קיים"}, datetime.date(2026, 12, 27)
        ))

    assert result["found"] is False
    assert result["query"] == "משהו שלא קיים"
    assert "hint" in result


def test_add_water_defaults_to_one_cup() -> None:
    user_id, _ = _new_user()
    with SessionLocal() as db:
        result = _run(agent._tool_add_water(db, user_id, {}, datetime.date(2026, 12, 27)))
    assert result["ok"] is True
    assert result["totalMl"] == store.CUP_ML


def test_run_agent_without_an_api_key_does_not_call_the_model() -> None:
    user_id, _ = _new_user()
    original = settings.openai_api_key
    object.__setattr__(settings, "openai_api_key", "")
    try:
        with SessionLocal() as db:
            reply = _run(agent.run_agent(db, _user(user_id), "אכלתי תפוח"))
    finally:
        object.__setattr__(settings, "openai_api_key", original)
    assert reply == agent.NOT_CONFIGURED_REPLY


# ---------------------------------------------------------------------------
# Agent loop with a scripted model
# ---------------------------------------------------------------------------


def _tool_call_response(name: str, arguments: dict[str, Any], call_id: str = "call_1"):
    from types import SimpleNamespace

    return SimpleNamespace(
        choices=[
            SimpleNamespace(
                message=SimpleNamespace(
                    content=None,
                    tool_calls=[
                        SimpleNamespace(
                            id=call_id,
                            type="function",
                            function=SimpleNamespace(name=name, arguments=json.dumps(arguments)),
                        )
                    ],
                )
            )
        ]
    )


def _text_response(text: str):
    from types import SimpleNamespace

    return SimpleNamespace(
        choices=[SimpleNamespace(message=SimpleNamespace(content=text, tool_calls=None))]
    )


def test_agent_loop_runs_the_tool_and_writes_only_that_users_tracker(monkeypatch) -> None:
    user_id, _ = _new_user()
    other_id, _ = _new_user()

    class _FakeClient:
        def __init__(self) -> None:
            self.completions = self
            self.chat = self
            self.requests: list[dict[str, Any]] = []
            self._script = [
                _tool_call_response(
                    "log_meal",
                    {"said": "תפוח", "source": "user", "calories": 95, "protein": 0.5, "carbohydrates": 25, "fat": 0.3},
                ),
                _text_response("נרשם: תפוח, 95 קל׳."),
            ]

        async def create(self, **kwargs):
            self.requests.append(kwargs)
            return self._script.pop(0)

    fake = _FakeClient()
    monkeypatch.setattr("openai.AsyncOpenAI", lambda **_: fake)
    original = settings.openai_api_key
    object.__setattr__(settings, "openai_api_key", "test-key")
    try:
        with SessionLocal() as db:
            reply = _run(agent.run_agent(db, _user(user_id), "אכלתי תפוח"))
    finally:
        object.__setattr__(settings, "openai_api_key", original)

    assert reply == "נרשם: תפוח, 95 קל׳."
    # The model got the tool result back before answering.
    tool_messages = [
        message
        for message in fake.requests[1]["messages"]
        if message.get("role") == "tool"
    ]
    assert len(tool_messages) == 1
    assert json.loads(tool_messages[0]["content"])["ok"] is True

    with SessionLocal() as db:
        mine = store.get_today_tracker(db, user_id, store.today_local())
        theirs = store.get_today_tracker(db, other_id, store.today_local())
    assert [entry["name"] for entry in mine["entries"]] == ["תפוח"]
    assert theirs["entries"] == []


def test_tool_arguments_cannot_name_another_account() -> None:
    """Own data only: an account id in a tool argument is refused, not honoured."""
    user_id, _ = _new_user()
    other_id, _ = _new_user()
    today = datetime.date(2026, 12, 27)

    with SessionLocal() as db:
        result = _run(
            agent._run_tool(
                db,
                user_id,
                "log_meal",
                {"name": "תפוח", "calories": 95, "user_id": other_id},
                today,
            )
        )
        mine = store.get_today_tracker(db, user_id, today)
        theirs = store.get_today_tracker(db, other_id, today)

    assert result["ok"] is False
    assert "scoping" in result["error"]
    assert mine["entries"] == []
    assert theirs["entries"] == []
