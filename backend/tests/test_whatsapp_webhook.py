"""Signature verification and phone-allowlist/linking tests for the WhatsApp bot.

No network: ``send_text`` and ``run_agent`` are replaced with recorders, so these
tests only exercise the webhook's own logic.
"""
from __future__ import annotations

import json
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.api.routes import whatsapp as wa
from app.core.config import settings
from app.db.database import SessionLocal
from app.db.models import WhatsAppLink
from app.main import create_app
from app.services import chat_guard as guard
from app.services import chat_inbound as inbound
from app.services.whatsapp_signature import compute_signature

client = TestClient(create_app(), raise_server_exceptions=True)

APP_SECRET = "test-app-secret"
VERIFY_TOKEN = "test-verify-token"


@pytest.fixture(autouse=True)
def _wa_config():
    """Configure the webhook for every test and restore the real settings after."""
    keys = (
        "whatsapp_app_secret",
        "whatsapp_verify_token",
        "whatsapp_token",
        "whatsapp_phone_number_id",
        "whatsapp_rate_limit_per_minute",
    )
    original = {key: getattr(settings, key) for key in keys}
    object.__setattr__(settings, "whatsapp_app_secret", APP_SECRET)
    object.__setattr__(settings, "whatsapp_verify_token", VERIFY_TOKEN)
    object.__setattr__(settings, "whatsapp_rate_limit_per_minute", 60)
    guard.reset()
    yield
    for key, value in original.items():
        object.__setattr__(settings, key, value)
    guard.reset()


@pytest.fixture
def sent(monkeypatch) -> list[tuple[str, str]]:
    """Capture replies instead of calling the Cloud API."""
    messages: list[tuple[str, str]] = []

    async def _fake_send(phone: str, text: str) -> None:
        messages.append((phone, text))

    monkeypatch.setattr(wa, "send_text", _fake_send)
    return messages


@pytest.fixture
def agent_calls(monkeypatch) -> list[tuple[str, str]]:
    """Record agent invocations and their (user id, text)."""
    calls: list[tuple[str, str]] = []

    async def _fake_agent(db, user, text, today=None):  # noqa: ANN001
        calls.append((user.id, text))
        return "נרשם ✅"

    # The agent call lives in the shared dispatch both transports use.
    monkeypatch.setattr(inbound, "run_agent", _fake_agent)
    return calls


def _auth_token() -> str:
    tag = uuid.uuid4().hex[:8]
    response = client.post(
        "/auth/register",
        json={
            "email": f"{tag}@wa-test.example.com",
            "username": f"w{tag}",
            "password": "Secure!Pass1",
        },
    )
    assert response.status_code == 201, response.text
    return response.json()["access_token"]


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _payload(phone: str, text: str, message_id: str | None = None, msg_type: str = "text") -> bytes:
    message: dict[str, Any] = {
        "from": phone,
        "id": message_id or f"wamid.{uuid.uuid4().hex}",
        "timestamp": "1766000000",
        "type": msg_type,
    }
    if msg_type == "text":
        message["text"] = {"body": text}
    else:
        message[msg_type] = {"id": "media-id", "mime_type": "image/jpeg"}
    body = {
        "object": "whatsapp_business_account",
        "entry": [
            {
                "id": "1234",
                "changes": [
                    {
                        "field": "messages",
                        "value": {
                            "messaging_product": "whatsapp",
                            "metadata": {"phone_number_id": "999"},
                            "messages": [message],
                        },
                    }
                ],
            }
        ],
    }
    return json.dumps(body).encode("utf-8")


def _post(raw: bytes, secret: str | None = APP_SECRET):
    headers = {"Content-Type": "application/json"}
    if secret is not None:
        headers["X-Hub-Signature-256"] = compute_signature(raw, secret)
    return client.post("/whatsapp/webhook", content=raw, headers=headers)


def _link_account(token: str, phone: str) -> str:
    """Issue a code in the app, then send it from WhatsApp. Returns the code."""
    created = client.post("/whatsapp/link-code", headers=_auth(token))
    assert created.status_code == 200, created.text
    code = created.json()["code"]
    response = _post(_payload(phone, code))
    assert response.status_code == 200, response.text
    return code


# ---------------------------------------------------------------------------
# Verification handshake
# ---------------------------------------------------------------------------


def test_get_webhook_echoes_challenge_with_the_right_token() -> None:
    response = client.get(
        "/whatsapp/webhook",
        params={"hub.mode": "subscribe", "hub.verify_token": VERIFY_TOKEN, "hub.challenge": "42"},
    )
    assert response.status_code == 200
    assert response.text == "42"


def test_get_webhook_rejects_a_wrong_token() -> None:
    response = client.get(
        "/whatsapp/webhook",
        params={"hub.mode": "subscribe", "hub.verify_token": "nope", "hub.challenge": "42"},
    )
    assert response.status_code == 403


def test_get_webhook_rejects_when_not_configured() -> None:
    object.__setattr__(settings, "whatsapp_verify_token", "")
    response = client.get(
        "/whatsapp/webhook",
        params={"hub.mode": "subscribe", "hub.verify_token": "", "hub.challenge": "42"},
    )
    assert response.status_code == 403


# ---------------------------------------------------------------------------
# Signature
# ---------------------------------------------------------------------------


def test_signed_payload_is_accepted(sent) -> None:
    response = _post(_payload("972500000001", "שלום"))
    assert response.status_code == 200


def test_missing_signature_header_is_rejected(sent) -> None:
    response = _post(_payload("972500000001", "שלום"), secret=None)
    assert response.status_code == 403
    assert sent == []


def test_wrong_signature_is_rejected(sent) -> None:
    response = _post(_payload("972500000001", "שלום"), secret="wrong-secret")
    assert response.status_code == 403
    assert sent == []


def test_tampered_body_is_rejected(sent) -> None:
    raw = _payload("972500000001", "שלום")
    signature = compute_signature(raw, APP_SECRET)
    tampered = raw[:-1] + b',"extra":1}'
    assert tampered != raw
    response = client.post(
        "/whatsapp/webhook",
        content=tampered,
        headers={"Content-Type": "application/json", "X-Hub-Signature-256": signature},
    )
    assert response.status_code == 403
    assert sent == []


def test_webhook_refuses_when_secret_is_not_configured(sent) -> None:
    object.__setattr__(settings, "whatsapp_app_secret", "")
    response = _post(_payload("972500000001", "שלום"))
    assert response.status_code == 503
    assert sent == []


# ---------------------------------------------------------------------------
# Message filtering
# ---------------------------------------------------------------------------


def test_non_text_messages_are_ignored(sent, agent_calls) -> None:
    response = _post(_payload("972500000002", "", msg_type="image"))
    assert response.status_code == 200
    assert sent == []
    assert agent_calls == []


def test_duplicate_message_id_is_processed_once(sent, agent_calls) -> None:
    token = _auth_token()
    _link_account(token, "972500000003")
    sent.clear()

    message_id = "wamid.DUPLICATE"
    _post(_payload("972500000003", "אכלתי תפוח", message_id=message_id))
    _post(_payload("972500000003", "אכלתי תפוח", message_id=message_id))

    assert len(agent_calls) == 1


# ---------------------------------------------------------------------------
# Linking
# ---------------------------------------------------------------------------


def test_unlinked_phone_gets_link_instructions_once(sent, agent_calls) -> None:
    phone = "972500000004"
    _post(_payload(phone, "אכלתי שניצל"))
    _post(_payload(phone, "עוד הודעה"))

    assert agent_calls == []
    assert len(sent) == 1
    assert phone == sent[0][0]
    assert "לחבר" in sent[0][1]


def test_link_code_links_the_phone_and_agent_runs_for_that_user(sent, agent_calls) -> None:
    token = _auth_token()
    phone = "972500000005"
    _link_account(token, phone)

    me = client.get("/auth/me", headers=_auth(token))
    assert me.status_code == 200, me.text
    user_id = me.json()["id"]

    sent.clear()
    _post(_payload(phone, "אכלתי תפוח"))

    assert len(agent_calls) == 1
    assert agent_calls[0] == (user_id, "אכלתי תפוח")

    status = client.get("/whatsapp/link", headers=_auth(token))
    assert status.status_code == 200
    assert status.json()["linked"] is True
    assert status.json()["phone"].endswith(phone[-4:])


def test_link_code_is_single_use(sent) -> None:
    token = _auth_token()
    code = _link_account(token, "972500000006")

    # A different phone reusing the same code must not link.
    _post(_payload("972500000007", code))
    assert any("לא תקין" in text for _, text in sent)

    with SessionLocal() as db:
        rows = db.query(WhatsAppLink).filter(WhatsAppLink.phone == "972500000007").all()
    assert rows == []


def test_expired_link_code_is_rejected(sent) -> None:
    token = _auth_token()
    phone = "972500000008"
    created = client.post("/whatsapp/link-code", headers=_auth(token))
    code = created.json()["code"]

    with SessionLocal() as db:
        row = (
            db.query(WhatsAppLink)
            .filter(WhatsAppLink.link_code_hash == wa.hash_link_code(code))
            .first()
        )
        assert row is not None
        row.code_expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
        db.commit()

    _post(_payload(phone, code))
    assert any("לא תקין" in text for _, text in sent)
    assert client.get("/whatsapp/link", headers=_auth(token)).json()["linked"] is False


def test_linked_phone_sending_a_code_does_not_run_the_agent(sent, agent_calls) -> None:
    token = _auth_token()
    phone = "972500000009"
    _link_account(token, phone)
    sent.clear()

    _post(_payload(phone, "123456"))

    assert agent_calls == []
    assert any("כבר מחובר" in text for _, text in sent)


def test_unlink_stops_agent_access(sent, agent_calls) -> None:
    token = _auth_token()
    phone = "972500000010"
    _link_account(token, phone)

    removed = client.delete("/whatsapp/link", headers=_auth(token))
    assert removed.status_code == 200
    assert removed.json()["linked"] is False

    sent.clear()
    _post(_payload(phone, "אכלתי תפוח"))

    assert agent_calls == []
    assert len(sent) == 1
    assert "לחבר" in sent[0][1]


def test_link_status_requires_authentication() -> None:
    assert client.get("/whatsapp/link").status_code == 401
    assert client.post("/whatsapp/link-code").status_code == 401
    assert client.delete("/whatsapp/link").status_code == 401


# ---------------------------------------------------------------------------
# Rate limit
# ---------------------------------------------------------------------------


def test_rate_limit_drops_messages_over_the_limit(sent, agent_calls) -> None:
    token = _auth_token()
    phone = "972500000011"
    _link_account(token, phone)
    guard.reset()  # the linking message counts against the same window
    object.__setattr__(settings, "whatsapp_rate_limit_per_minute", 2)

    for _ in range(5):
        _post(_payload(phone, "אכלתי תפוח"))

    assert len(agent_calls) == 2


# ---------------------------------------------------------------------------
# configured flag (the app hides the settings row while the bot is unset up)
# ---------------------------------------------------------------------------


def test_link_status_reports_not_configured_without_the_cloud_api_env() -> None:
    token = _auth_token()
    response = client.get("/whatsapp/link", headers=_auth(token))
    assert response.status_code == 200, response.text
    assert response.json()["configured"] is False


def test_link_status_reports_configured_when_every_env_var_is_set() -> None:
    token = _auth_token()
    object.__setattr__(settings, "whatsapp_token", "test-token")
    object.__setattr__(settings, "whatsapp_phone_number_id", "123456")
    # app secret and verify token are already set by the autouse fixture.
    response = client.get("/whatsapp/link", headers=_auth(token))
    assert response.status_code == 200, response.text
    assert response.json()["configured"] is True


def test_configured_flag_is_false_when_one_env_var_is_missing() -> None:
    token = _auth_token()
    object.__setattr__(settings, "whatsapp_token", "test-token")
    object.__setattr__(settings, "whatsapp_phone_number_id", "123456")
    object.__setattr__(settings, "whatsapp_verify_token", "")
    response = client.get("/whatsapp/link", headers=_auth(token))
    assert response.json()["configured"] is False
