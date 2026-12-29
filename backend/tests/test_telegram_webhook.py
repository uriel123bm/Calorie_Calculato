"""Telegram transport tests: secret header, linking, scoping, rate limit.

No network: ``send_text`` and ``run_agent`` are replaced with recorders, so these
tests only exercise the webhook's own logic. The linking code is issued through
the app's existing endpoint (``POST /whatsapp/link-code``), which is the point:
one code works on either transport.
"""
from __future__ import annotations

import itertools
import json
import uuid
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.api.routes import telegram as tg
from app.core.config import settings
from app.db.database import SessionLocal
from app.db.models import TelegramLink, WhatsAppLink
from app.main import create_app
from app.services import chat_guard as guard
from app.services import chat_inbound as inbound

client = TestClient(create_app(), raise_server_exceptions=True)

WEBHOOK_SECRET = "test-telegram-secret"
_UPDATE_IDS = itertools.count(1000)


@pytest.fixture(autouse=True)
def _tg_config():
    """Configure the webhook for every test and restore the real settings after."""
    keys = ("telegram_webhook_secret", "telegram_rate_limit_per_minute")
    original = {key: getattr(settings, key) for key in keys}
    object.__setattr__(settings, "telegram_webhook_secret", WEBHOOK_SECRET)
    object.__setattr__(settings, "telegram_rate_limit_per_minute", 60)
    guard.reset()
    yield
    for key, value in original.items():
        object.__setattr__(settings, key, value)
    guard.reset()


@pytest.fixture
def sent(monkeypatch) -> list[tuple[str, str]]:
    """Capture replies instead of calling the Bot API."""
    messages: list[tuple[str, str]] = []

    async def _fake_send(chat_id: str, text: str) -> None:
        messages.append((chat_id, text))

    monkeypatch.setattr(tg, "send_text", _fake_send)
    return messages


@pytest.fixture
def agent_calls(monkeypatch) -> list[tuple[str, str]]:
    """Record agent invocations and their (user id, text)."""
    calls: list[tuple[str, str]] = []

    async def _fake_agent(db, user, text, today=None):  # noqa: ANN001
        calls.append((user.id, text))
        return "נרשם ✅"

    monkeypatch.setattr(inbound, "run_agent", _fake_agent)
    return calls


def _auth_token() -> str:
    tag = uuid.uuid4().hex[:8]
    response = client.post(
        "/auth/register",
        json={
            "email": f"{tag}@tg-test.example.com",
            "username": f"t{tag}",
            "password": "Secure!Pass1",
        },
    )
    assert response.status_code == 201, response.text
    return response.json()["access_token"]


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _user_id(token: str) -> str:
    me = client.get("/auth/me", headers=_auth(token))
    assert me.status_code == 200, me.text
    return me.json()["id"]


def _update(
    chat_id: int,
    text: str,
    update_id: int | None = None,
    *,
    chat_type: str = "private",
    is_bot: bool = False,
) -> bytes:
    message: dict[str, Any] = {
        "message_id": next(_UPDATE_IDS),
        "from": {"id": chat_id, "is_bot": is_bot, "first_name": "Test"},
        "chat": {"id": chat_id, "type": chat_type},
        "date": 1766000000,
        "text": text,
    }
    return json.dumps(
        {
            "update_id": update_id if update_id is not None else next(_UPDATE_IDS),
            "message": message,
        }
    ).encode("utf-8")


def _post(raw: bytes, secret: str | None = WEBHOOK_SECRET):
    headers = {"Content-Type": "application/json"}
    if secret is not None:
        headers[tg.SECRET_HEADER] = secret
    return client.post("/telegram/webhook", content=raw, headers=headers)


def _link_chat(token: str, chat_id: int) -> str:
    """Issue a code in the app, then send it from Telegram. Returns the code."""
    created = client.post("/whatsapp/link-code", headers=_auth(token))
    assert created.status_code == 200, created.text
    code = created.json()["code"]
    response = _post(_update(chat_id, code))
    assert response.status_code == 200, response.text
    return code


# ---------------------------------------------------------------------------
# Secret token
# ---------------------------------------------------------------------------


def test_update_with_the_right_secret_is_accepted(sent) -> None:
    response = _post(_update(900000001, "שלום"))
    assert response.status_code == 200
    assert response.json() == {"ok": True}


def test_missing_secret_header_is_rejected(sent, agent_calls) -> None:
    response = _post(_update(900000002, "שלום"), secret=None)
    assert response.status_code == 403
    assert sent == []
    assert agent_calls == []


def test_wrong_secret_is_rejected(sent) -> None:
    response = _post(_update(900000003, "שלום"), secret="not-the-secret")
    assert response.status_code == 403
    assert sent == []


def test_non_ascii_secret_header_is_refused_not_a_server_error(sent) -> None:
    # Bytes, because httpx refuses to send a non-ASCII str header; a real client
    # can still put raw bytes on the wire, which is what this reproduces.
    response = _post(_update(900000028, "שלום"), secret=b"caf\xc3\xa9")
    assert response.status_code == 403
    assert sent == []


def test_webhook_refuses_when_the_secret_is_not_configured(sent) -> None:
    object.__setattr__(settings, "telegram_webhook_secret", "")
    response = _post(_update(900000004, "שלום"))
    assert response.status_code == 503
    assert sent == []


def test_malformed_payload_is_rejected(sent) -> None:
    response = _post(b"not json")
    assert response.status_code == 400
    assert sent == []


# ---------------------------------------------------------------------------
# Update filtering
# ---------------------------------------------------------------------------


def test_group_chat_updates_are_ignored(sent, agent_calls) -> None:
    response = _post(_update(-900000005, "אכלתי תפוח", chat_type="group"))
    assert response.status_code == 200
    assert sent == []
    assert agent_calls == []


def test_messages_from_bots_are_ignored(sent, agent_calls) -> None:
    response = _post(_update(900000006, "אכלתי תפוח", is_bot=True))
    assert response.status_code == 200
    assert sent == []
    assert agent_calls == []


def test_non_text_updates_are_ignored(sent, agent_calls) -> None:
    raw = json.dumps(
        {"update_id": 424242, "message": {"chat": {"id": 900000007, "type": "private"}}}
    ).encode("utf-8")
    response = _post(raw)
    assert response.status_code == 200
    assert sent == []
    assert agent_calls == []


def test_duplicate_update_id_is_processed_once(sent, agent_calls) -> None:
    token = _auth_token()
    chat_id = 900000008
    _link_chat(token, chat_id)
    sent.clear()

    update_id = 555000
    _post(_update(chat_id, "אכלתי תפוח", update_id=update_id))
    _post(_update(chat_id, "אכלתי תפוח", update_id=update_id))

    assert len(agent_calls) == 1


# ---------------------------------------------------------------------------
# Linking
# ---------------------------------------------------------------------------


def test_unlinked_chat_gets_link_instructions_once(sent, agent_calls) -> None:
    chat_id = 900000010
    _post(_update(chat_id, "אכלתי שניצל"))
    _post(_update(chat_id, "עוד הודעה"))

    assert agent_calls == []
    assert len(sent) == 1
    assert sent[0][0] == str(chat_id)
    assert "לחבר" in sent[0][1]


def test_app_code_links_the_chat_and_the_agent_runs_for_that_user(sent, agent_calls) -> None:
    token = _auth_token()
    chat_id = 900000011
    _link_chat(token, chat_id)

    user_id = _user_id(token)
    sent.clear()
    _post(_update(chat_id, "אכלתי תפוח"))

    assert agent_calls == [(user_id, "אכלתי תפוח")]

    status = client.get("/telegram/link", headers=_auth(token))
    assert status.status_code == 200
    assert status.json()["linked"] is True
    assert status.json()["chat"].endswith(str(chat_id)[-4:])


def test_link_code_is_single_use_across_transports(sent) -> None:
    token = _auth_token()
    code = _link_chat(token, 900000012)

    # The code is cleared the moment it links, so a second chat cannot reuse it.
    _post(_update(900000013, code))
    assert any("לא תקין" in text for _, text in sent)

    with SessionLocal() as db:
        assert db.query(TelegramLink).filter(TelegramLink.chat_id == "900000013").count() == 0
        row = db.query(WhatsAppLink).filter(WhatsAppLink.user_id == _user_id(token)).first()
        assert row is not None
        assert row.link_code_hash is None


def test_expired_link_code_is_rejected(sent) -> None:
    import datetime

    token = _auth_token()
    chat_id = 900000014
    created = client.post("/whatsapp/link-code", headers=_auth(token))
    code = created.json()["code"]

    with SessionLocal() as db:
        row = (
            db.query(WhatsAppLink)
            .filter(WhatsAppLink.user_id == _user_id(token))
            .first()
        )
        assert row is not None
        row.code_expires_at = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(
            minutes=1
        )
        db.commit()

    _post(_update(chat_id, code))
    assert any("לא תקין" in text for _, text in sent)
    assert client.get("/telegram/link", headers=_auth(token)).json()["linked"] is False


def test_a_chat_already_linked_to_another_account_is_not_moved(sent) -> None:
    first = _auth_token()
    chat_id = 900000015
    _link_chat(first, chat_id)

    second = _auth_token()
    second_code = client.post("/whatsapp/link-code", headers=_auth(second)).json()["code"]
    sent.clear()
    _post(_update(chat_id, second_code))

    # The chat stays on the first account: a linked chat is answered, not relinked.
    assert any("כבר מחובר" in text for _, text in sent)
    assert client.get("/telegram/link", headers=_auth(first)).json()["linked"] is True
    assert client.get("/telegram/link", headers=_auth(second)).json()["linked"] is False

    # And the second account's code is still live for a chat of its own.
    _post(_update(900000099, second_code))
    assert client.get("/telegram/link", headers=_auth(second)).json()["linked"] is True


def test_start_deep_link_links_the_chat(sent, agent_calls) -> None:
    """t.me/<bot>?start=<code> arrives as "/start <code>" - one tap, same checks."""
    token = _auth_token()
    chat_id = 900000023
    created = client.post("/whatsapp/link-code", headers=_auth(token))
    code = created.json()["code"]

    _post(_update(chat_id, f"/start {code}"))

    assert any("החיבור בוצע" in text for _, text in sent)
    assert client.get("/telegram/link", headers=_auth(token)).json()["linked"] is True

    sent.clear()
    _post(_update(chat_id, "אכלתי תפוח"))
    assert agent_calls == [(_user_id(token), "אכלתי תפוח")]


def test_start_with_an_expired_code_is_rejected(sent) -> None:
    import datetime

    token = _auth_token()
    created = client.post("/whatsapp/link-code", headers=_auth(token))
    code = created.json()["code"]
    with SessionLocal() as db:
        row = db.query(WhatsAppLink).filter(WhatsAppLink.user_id == _user_id(token)).first()
        assert row is not None
        row.code_expires_at = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(
            minutes=1
        )
        db.commit()

    _post(_update(900000024, f"/start {code}"))

    assert any("לא תקין" in text for _, text in sent)
    assert client.get("/telegram/link", headers=_auth(token)).json()["linked"] is False


def test_start_with_a_used_code_does_not_link_a_second_chat(sent) -> None:
    token = _auth_token()
    created = client.post("/whatsapp/link-code", headers=_auth(token))
    code = created.json()["code"]
    _post(_update(900000025, f"/start {code}"))

    sent.clear()
    _post(_update(900000026, f"/start {code}"))

    assert any("לא תקין" in text for _, text in sent)
    with SessionLocal() as db:
        assert db.query(TelegramLink).filter(TelegramLink.chat_id == "900000026").count() == 0


def test_plain_start_without_a_code_gets_the_link_instructions(sent, agent_calls) -> None:
    _post(_update(900000027, "/start"))

    assert agent_calls == []
    assert len(sent) == 1
    assert "לחבר" in sent[0][1]


def test_linked_chat_sending_a_code_does_not_run_the_agent(sent, agent_calls) -> None:
    token = _auth_token()
    chat_id = 900000016
    _link_chat(token, chat_id)
    sent.clear()

    _post(_update(chat_id, "123456"))

    assert agent_calls == []
    assert any("כבר מחובר" in text for _, text in sent)


def test_each_chat_is_scoped_to_its_own_account(sent, agent_calls) -> None:
    first, second = _auth_token(), _auth_token()
    _link_chat(first, 900000017)
    _link_chat(second, 900000018)
    sent.clear()

    _post(_update(900000017, "אכלתי תפוח"))
    _post(_update(900000018, "אכלתי אגס"))

    assert agent_calls == [
        (_user_id(first), "אכלתי תפוח"),
        (_user_id(second), "אכלתי אגס"),
    ]


def test_unlink_stops_agent_access(sent, agent_calls) -> None:
    token = _auth_token()
    chat_id = 900000019
    _link_chat(token, chat_id)

    removed = client.delete("/telegram/link", headers=_auth(token))
    assert removed.status_code == 200
    assert removed.json()["linked"] is False

    sent.clear()
    _post(_update(chat_id, "אכלתי תפוח"))

    assert agent_calls == []
    assert len(sent) == 1
    assert "לחבר" in sent[0][1]


def test_link_endpoints_require_authentication() -> None:
    assert client.get("/telegram/link").status_code == 401
    assert client.delete("/telegram/link").status_code == 401


def test_link_status_reports_not_configured_without_the_env() -> None:
    token = _auth_token()
    object.__setattr__(settings, "telegram_bot_token", "")
    response = client.get("/telegram/link", headers=_auth(token))
    assert response.status_code == 200
    assert response.json()["configured"] is False


# ---------------------------------------------------------------------------
# Rate limit
# ---------------------------------------------------------------------------


def test_rate_limit_drops_messages_over_the_limit(sent, agent_calls) -> None:
    token = _auth_token()
    chat_id = 900000020
    _link_chat(token, chat_id)
    guard.reset()  # the linking message counts against the same window
    object.__setattr__(settings, "telegram_rate_limit_per_minute", 2)

    for _ in range(5):
        _post(_update(chat_id, "אכלתי תפוח"))

    assert len(agent_calls) == 2


def test_rate_limit_is_per_chat(sent, agent_calls) -> None:
    first, second = _auth_token(), _auth_token()
    _link_chat(first, 900000021)
    _link_chat(second, 900000022)
    guard.reset()
    object.__setattr__(settings, "telegram_rate_limit_per_minute", 1)

    _post(_update(900000021, "אכלתי תפוח"))
    _post(_update(900000021, "אכלתי תפוח"))
    _post(_update(900000022, "אכלתי אגס"))

    assert agent_calls == [(_user_id(first), "אכלתי תפוח"), (_user_id(second), "אכלתי אגס")]
