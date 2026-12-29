"""Validation of AI nutrition estimates before they reach users."""
from __future__ import annotations

import asyncio
import dataclasses
from types import SimpleNamespace

import pytest

from app.services import ai_fallback


def test_parse_clamps_values_to_physical_limits_per_100g() -> None:
    n = ai_fallback._parse_response(
        '{"calories": 50000, "protein": 300, "carbohydrates": 120, "sugar": 500, "fat": 101, "sodium": 900000}'
    )
    assert n.calories == 900
    assert n.protein == 100
    assert n.carbohydrates == 100
    assert n.sugar == 100
    assert n.fat == 100
    assert n.sodium == 40000


def test_parse_rejects_nan_negative_and_junk() -> None:
    n = ai_fallback._parse_response('{"calories": NaN, "protein": -4, "carbohydrates": "abc", "fat": Infinity}')
    assert (n.calories, n.protein, n.carbohydrates, n.fat) == (0, 0, 0, 0)


@pytest.mark.parametrize("payload", ["[]", '"text"', "null"])
def test_parse_non_object_response_is_an_error_not_a_crash(payload: str) -> None:
    with pytest.raises(ValueError):
        ai_fallback._parse_response(payload)


def _fake_openai(monkeypatch, content: str) -> None:
    class FakeClient:
        def __init__(self, **_):
            async def create(**_):
                return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=content))])

            self.chat = SimpleNamespace(completions=SimpleNamespace(create=create))

    import openai

    monkeypatch.setattr(openai, "AsyncOpenAI", FakeClient)
    monkeypatch.setattr(ai_fallback, "settings", dataclasses.replace(ai_fallback.settings, openai_api_key="test"))


def test_estimate_with_list_response_returns_zero_confidence(monkeypatch) -> None:
    _fake_openai(monkeypatch, "[]")
    est = asyncio.run(ai_fallback.estimate("עגבניה"))
    assert est.confidence == 0
    assert est.nutrition.calories == 0


def test_estimate_with_all_zero_values_is_not_presented_as_confident(monkeypatch) -> None:
    _fake_openai(monkeypatch, '{"calories": 0, "protein": 0, "carbohydrates": 0, "fat": 0}')
    est = asyncio.run(ai_fallback.estimate("משהו לא ידוע"))
    assert est.confidence == 0


def test_ai_atwater_mismatch_is_not_a_ready_value(monkeypatch) -> None:
    """10 g protein + 10 g carb + 10 g fat is ~170 kcal, not 40."""
    _fake_openai(
        monkeypatch,
        '{"calories": 40, "protein": 10, "carbohydrates": 10, "sugar": 0, "fat": 10, "sodium": 0}',
    )
    est = asyncio.run(ai_fallback.estimate("עוף"))
    assert est.confidence == 0
    assert est.needs_confirmation is False
    assert est.nutrition.calories == 0


def test_plausible_ai_estimate_needs_confirmation(monkeypatch) -> None:
    _fake_openai(
        monkeypatch,
        '{"calories": 165, "protein": 31, "carbohydrates": 0, "sugar": 0, "fat": 3.6, "sodium": 70}',
    )
    est = asyncio.run(ai_fallback.estimate("חזה עוף צלוי"))
    assert est.confidence > 0
    assert est.source == "ai_estimate"
    assert est.needs_confirmation is True
    assert est.nutrition.calories == 165


def test_soft_drink_ai_hallucination_with_high_protein_is_rejected(monkeypatch) -> None:
    """Cola is ~0 g protein / 100 g; snack-like AI answers must not be auto-filled."""
    _fake_openai(
        monkeypatch,
        '{"calories": 370, "protein": 12, "carbohydrates": 60, "sugar": 0, "fat": 6, "sodium": 5}',
    )
    est = asyncio.run(ai_fallback.estimate("קולה"))
    assert est.confidence == 0
    assert est.nutrition.protein == 0
    assert est.nutrition.calories == 0


@pytest.mark.parametrize(
    ("override", "expected"),
    [(None, "gpt-6-luna"), ("   ", "gpt-6-luna"), ("gpt-4o-mini", "gpt-4o-mini")],
)
def test_model_default_and_explicit_override(monkeypatch, override, expected) -> None:
    from app.core.config import get_settings

    if override is None:
        monkeypatch.delenv("OPENAI_MODEL", raising=False)
    else:
        monkeypatch.setenv("OPENAI_MODEL", override)
    assert get_settings().openai_model == expected


@pytest.mark.parametrize("model", ["gpt-6-luna", "gpt-4o-mini"])
def test_sdk_sends_expected_json_request_without_network(monkeypatch, model) -> None:
    """Exercise real SDK serialization against a mock, never a paid API."""
    import json

    import httpx
    import openai

    captured = []
    result_payload = {
        "calories": 165,
        "protein": 31,
        "carbohydrates": 0,
        "sugar": 0,
        "fat": 3.6,
        "sodium": 70,
    }

    def handler(request):
        captured.append(json.loads(request.content))
        return httpx.Response(
            200,
            json={
                "id": "chatcmpl-mock",
                "object": "chat.completion",
                "created": 1,
                "model": model,
                "choices": [
                    {
                        "index": 0,
                        "message": {"role": "assistant", "content": json.dumps(result_payload)},
                        "finish_reason": "stop",
                    }
                ],
            },
        )

    real_client = openai.AsyncOpenAI
    monkeypatch.setattr(
        ai_fallback, "settings",
        dataclasses.replace(ai_fallback.settings, openai_api_key="test-only", openai_model=model),
    )

    async def run():
        async with real_client(
            api_key="test-only",
            base_url="https://mock.invalid/v1",
            http_client=httpx.AsyncClient(transport=httpx.MockTransport(handler)),
            max_retries=0,
        ) as client:
            monkeypatch.setattr(openai, "AsyncOpenAI", lambda **_: client)
            return await ai_fallback.estimate("חזה עוף צלוי")

    est = asyncio.run(run())
    assert len(captured) == 1
    payload = captured[0]
    assert payload["model"] == model
    assert payload["response_format"] == {"type": "json_object"}
    assert "חזה עוף צלוי" in payload["messages"][1]["content"]
    if model == "gpt-6-luna":
        assert payload["reasoning_effort"] == "none"
        assert payload["max_completion_tokens"] == 300
        assert "temperature" not in payload
    else:
        assert payload["temperature"] == 0.1
        assert "reasoning_effort" not in payload
    assert est.nutrition.calories == 165
    assert est.confidence == 0.5
    assert est.needs_confirmation


@pytest.mark.parametrize("finish_reason", ["length", "content_filter"])
def test_incomplete_response_never_becomes_an_estimate(monkeypatch, finish_reason) -> None:
    import openai

    class FakeClient:
        def __init__(self, **_):
            async def create(**_):
                return SimpleNamespace(choices=[SimpleNamespace(
                    finish_reason=finish_reason,
                    message=SimpleNamespace(content='{"calories": 165, "protein": 31, "fat": 3.6}'),
                )])

            self.chat = SimpleNamespace(completions=SimpleNamespace(create=create))

    monkeypatch.setattr(openai, "AsyncOpenAI", FakeClient)
    monkeypatch.setattr(ai_fallback, "settings", dataclasses.replace(
        ai_fallback.settings, openai_api_key="test-only", openai_model="gpt-6-luna"))
    est = asyncio.run(ai_fallback.estimate("חזה עוף צלוי"))
    assert est.confidence == 0
    assert est.nutrition.calories == 0


@pytest.mark.parametrize("exc", [RuntimeError, asyncio.TimeoutError])
def test_provider_failure_keeps_graceful_zero_estimate(monkeypatch, exc) -> None:
    import openai

    class FakeClient:
        def __init__(self, **_):
            async def create(**_):
                raise exc("simulated unavailable provider")

            self.chat = SimpleNamespace(completions=SimpleNamespace(create=create))

    monkeypatch.setattr(openai, "AsyncOpenAI", FakeClient)
    monkeypatch.setattr(ai_fallback, "settings", dataclasses.replace(
        ai_fallback.settings, openai_api_key="test-only", openai_model="gpt-6-luna"))
    est = asyncio.run(ai_fallback.estimate("מאכל שלא נמצא"))
    assert est.confidence == 0
    assert est.nutrition.calories == 0


def test_missing_key_never_creates_provider_client(monkeypatch) -> None:
    import openai

    def forbidden(**_):
        pytest.fail("A missing API key must not initiate a provider client")

    monkeypatch.setattr(openai, "AsyncOpenAI", forbidden)
    monkeypatch.setattr(ai_fallback, "settings", dataclasses.replace(
        ai_fallback.settings, openai_api_key="", openai_model="gpt-6-luna"))
    est = asyncio.run(ai_fallback.estimate("מאכל שלא נמצא"))
    assert est.confidence == 0
    assert est.source == "unknown"


@pytest.mark.parametrize("catalog", ["local", "openfoodfacts"])
def test_analyze_catalog_hit_bypasses_ai(monkeypatch, catalog) -> None:
    """The unchanged public analysis route never invokes AI on catalog hits."""
    from fastapi.testclient import TestClient

    from app.main import app
    from app.models.ingredient import NutritionPer100g
    from app.services import nutrition_lookup

    hit = nutrition_lookup.LookupResult(
        nutrition=NutritionPer100g(calories=165, protein=31, fat=3.6),
        confidence=0.9 if catalog == "local" else 0.7,
        source=catalog,
        matched_name="מאכל בדיקה",
    )

    async def forbidden(*_):
        pytest.fail("Catalog hit must not invoke AI")

    async def off_hit(*_, **__):
        if catalog == "local":
            pytest.fail("Local catalog hit must not invoke Open Food Facts")
        return [hit]

    monkeypatch.setattr(nutrition_lookup, "_local_lookup", lambda _: hit if catalog == "local" else None)
    monkeypatch.setattr(nutrition_lookup, "_openfoodfacts_candidates", off_hit)
    monkeypatch.setattr(ai_fallback, "estimate", forbidden)
    with TestClient(app) as client:
        response = client.post("/ingredients/analyze", json={
            "ingredient_name": "מאכל בדיקה", "quantity": 50, "unit": "גרם"})
    assert response.status_code == 200
    body = response.json()
    assert body["source"] == catalog
    assert body["nutrition_for_quantity"]["calories"] == 82.5


def test_analyze_catalog_miss_returns_confirmable_scaled_ai(monkeypatch) -> None:
    """Both catalog misses must produce a suggestion, not a confirmed total."""
    from fastapi.testclient import TestClient

    from app.main import app
    from app.services import nutrition_lookup

    async def off_miss(*_, **__):
        return []

    monkeypatch.setattr(nutrition_lookup, "_local_lookup", lambda _: None)
    monkeypatch.setattr(nutrition_lookup, "_openfoodfacts_candidates", off_miss)
    _fake_openai(monkeypatch, '{"calories": 165, "protein": 31, "carbohydrates": 0, "sugar": 0, "fat": 3.6, "sodium": 70}')
    with TestClient(app) as client:
        response = client.post("/ingredients/analyze", json={
            "ingredient_name": "מאכל בדיקה", "quantity": 50, "unit": "גרם"})
    assert response.status_code == 200
    body = response.json()
    assert body["source"] == "ai_estimate"
    assert body["needs_confirmation"] is True
    assert body["confidence"] == 0.5
    assert body["nutrition_for_quantity"]["calories"] == 82.5
