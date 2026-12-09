"""
Tests for the coach-trainee chat.

The chat exists because the coach's old "send a push notification" action only
worked when the trainee had notifications enabled (it answered 404 when the
trainee had no subscription). These tests pin the behaviour that matters:

  - both sides of an active relationship can send and read,
  - nobody else can read or write a conversation,
  - a message is stored even when Web Push fails or there is no subscription,
  - unread counts and read receipts follow the recipient,
  - an ended relationship closes the conversation.
"""
from __future__ import annotations

import uuid

import pytest
from fastapi.testclient import TestClient

from app.main import create_app

app = create_app()
client = TestClient(app, raise_server_exceptions=True)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _new_user(suffix: str = "") -> dict:
    tag = f"{suffix}{uuid.uuid4().hex[:8]}"
    r = client.post(
        "/auth/register",
        json={
            "email": f"user{tag}@test.example",
            "username": f"user{tag}",
            "password": "TestPass123!",
        },
    )
    assert r.status_code == 201, r.text
    data = r.json()
    return {
        "access_token": data["access_token"],
        "id": data["user"]["id"],
        "email": data["user"]["email"],
        "username": data["user"]["username"],
    }


def _auth(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def _pair() -> tuple[dict, dict, str]:
    """Create a coach, a trainee, and their active relationship id."""
    coach = _new_user("coach")
    trainee = _new_user("trainee")
    client.post("/coach/profile", json={}, headers=_auth(coach["access_token"]))
    client.post(
        "/coach/invitations",
        json={"trainee_email": trainee["email"]},
        headers=_auth(coach["access_token"]),
    )
    invitations = client.get(
        "/trainee/invitations", headers=_auth(trainee["access_token"])
    ).json()
    inv_id = invitations[0]["id"]
    rel = client.post(
        f"/trainee/invitations/{inv_id}/accept",
        headers=_auth(trainee["access_token"]),
    ).json()
    return coach, trainee, rel["id"]


def _send(token: str, relationship_id: str, body: str):
    return client.post(
        f"/coaching/chat/{relationship_id}/messages",
        json={"body": body},
        headers=_auth(token),
    )


# ---------------------------------------------------------------------------
# Sending and reading
# ---------------------------------------------------------------------------


class TestChatMessages:
    def test_coach_message_reaches_trainee(self) -> None:
        coach, trainee, rel_id = _pair()

        r = _send(coach["access_token"], rel_id, "איך הולך עם הדיווחים?")
        assert r.status_code == 201, r.text
        sent = r.json()
        assert sent["body"] == "איך הולך עם הדיווחים?"
        assert sent["mine"] is True
        assert sent["read_at"] is None

        r = client.get(
            f"/coaching/chat/{rel_id}/messages", headers=_auth(trainee["access_token"])
        )
        assert r.status_code == 200
        messages = r.json()
        assert len(messages) == 1
        assert messages[0]["body"] == "איך הולך עם הדיווחים?"
        assert messages[0]["sender_user_id"] == coach["id"]
        assert messages[0]["mine"] is False

    def test_trainee_can_reply(self) -> None:
        coach, trainee, rel_id = _pair()
        _send(coach["access_token"], rel_id, "מה שלומך?")
        r = _send(trainee["access_token"], rel_id, "בסדר גמור, תודה!")

        assert r.status_code == 201, r.text
        messages = client.get(
            f"/coaching/chat/{rel_id}/messages", headers=_auth(coach["access_token"])
        ).json()
        assert [m["body"] for m in messages] == ["מה שלומך?", "בסדר גמור, תודה!"]
        # Read by the coach: their own message is "mine", the reply is not.
        assert messages[0]["mine"] is True
        assert messages[1]["mine"] is False

    def test_messages_come_back_oldest_first_and_respect_limit(self) -> None:
        coach, _trainee, rel_id = _pair()
        for i in range(5):
            _send(coach["access_token"], rel_id, f"הודעה {i}")

        messages = client.get(
            f"/coaching/chat/{rel_id}/messages?limit=3",
            headers=_auth(coach["access_token"]),
        ).json()
        assert [m["body"] for m in messages] == ["הודעה 2", "הודעה 3", "הודעה 4"]

    def test_body_is_trimmed_and_blank_is_rejected(self) -> None:
        coach, _trainee, rel_id = _pair()
        r = _send(coach["access_token"], rel_id, "   שלום   ")
        assert r.status_code == 201
        assert r.json()["body"] == "שלום"

        assert _send(coach["access_token"], rel_id, "   ").status_code == 422
        assert _send(coach["access_token"], rel_id, "").status_code == 422

    def test_timestamps_carry_a_utc_offset(self) -> None:
        # The browser must not read a naive timestamp as local time.
        coach, _trainee, rel_id = _pair()
        created = _send(coach["access_token"], rel_id, "שעה").json()["created_at"]
        assert created.endswith("+00:00")

        thread = client.get(
            "/coaching/chat/unread", headers=_auth(coach["access_token"])
        )
        assert thread.status_code == 200

    def test_long_body_is_rejected(self) -> None:
        coach, _trainee, rel_id = _pair()
        assert _send(coach["access_token"], rel_id, "א" * 1001).status_code == 422


# ---------------------------------------------------------------------------
# Access control
# ---------------------------------------------------------------------------


class TestChatAccess:
    def test_outsider_cannot_read_the_conversation(self) -> None:
        _coach, _trainee, rel_id = _pair()
        outsider = _new_user("outsider")
        r = client.get(
            f"/coaching/chat/{rel_id}/messages", headers=_auth(outsider["access_token"])
        )
        assert r.status_code == 404

    def test_outsider_cannot_write_to_the_conversation(self) -> None:
        _coach, _trainee, rel_id = _pair()
        outsider = _new_user("outsider")
        assert _send(outsider["access_token"], rel_id, "היי").status_code == 404

    def test_another_coach_cannot_use_someone_elses_chat(self) -> None:
        _coach, _trainee, rel_id = _pair()
        other_coach = _new_user("coach")
        client.post("/coach/profile", json={}, headers=_auth(other_coach["access_token"]))
        assert _send(other_coach["access_token"], rel_id, "היי").status_code == 404

    def test_unknown_relationship_is_404(self) -> None:
        user = _new_user("solo")
        r = client.get(
            f"/coaching/chat/{uuid.uuid4()}/messages", headers=_auth(user["access_token"])
        )
        assert r.status_code == 404

    def test_chat_requires_authentication(self) -> None:
        _coach, _trainee, rel_id = _pair()
        assert client.get(f"/coaching/chat/{rel_id}/messages").status_code == 401

    def test_ended_relationship_closes_the_chat(self) -> None:
        coach, trainee, rel_id = _pair()
        assert _send(coach["access_token"], rel_id, "לפני הסיום").status_code == 201

        # Coach removes the trainee → relationship ended.
        assert (
            client.post(
                f"/coach/relationships/{rel_id}/end",
                headers=_auth(coach["access_token"]),
            ).status_code
            in (200, 204)
        )

        assert _send(coach["access_token"], rel_id, "אחרי הסיום").status_code == 403
        assert _send(trainee["access_token"], rel_id, "אחרי הסיום").status_code == 403
        r = client.get(
            f"/coaching/chat/{rel_id}/messages", headers=_auth(trainee["access_token"])
        )
        assert r.status_code == 403


# ---------------------------------------------------------------------------
# Unread counts and read receipts
# ---------------------------------------------------------------------------


class TestChatUnread:
    def test_unread_counts_follow_the_recipient(self) -> None:
        coach, trainee, rel_id = _pair()
        _send(coach["access_token"], rel_id, "אחת")
        _send(coach["access_token"], rel_id, "שתיים")

        trainee_view = client.get(
            "/coaching/chat/unread", headers=_auth(trainee["access_token"])
        ).json()
        assert trainee_view["total"] == 2
        assert trainee_view["threads"][0]["relationship_id"] == rel_id
        assert trainee_view["threads"][0]["counterpart_username"] == coach["username"]
        assert trainee_view["threads"][0]["counterpart_role"] == "coach"
        assert trainee_view["threads"][0]["last_body"] == "שתיים"
        assert trainee_view["threads"][0]["last_from_me"] is False

        # The coach wrote both, so the coach has nothing unread.
        coach_view = client.get(
            "/coaching/chat/unread", headers=_auth(coach["access_token"])
        ).json()
        assert coach_view["total"] == 0

    def test_read_marks_only_the_other_sides_messages(self) -> None:
        coach, trainee, rel_id = _pair()
        _send(coach["access_token"], rel_id, "מהמאמן")
        _send(trainee["access_token"], rel_id, "מהמתאמן")

        assert (
            client.post(
                f"/coaching/chat/{rel_id}/read", headers=_auth(trainee["access_token"])
            ).status_code
            == 204
        )

        assert (
            client.get("/coaching/chat/unread", headers=_auth(trainee["access_token"]))
            .json()["total"]
            == 0
        )
        # The coach still has the trainee's message unread.
        coach_view = client.get(
            "/coaching/chat/unread", headers=_auth(coach["access_token"])
        ).json()
        assert coach_view["total"] == 1

    def test_unread_ignores_ended_relationships(self) -> None:
        coach, trainee, rel_id = _pair()
        _send(coach["access_token"], rel_id, "שלום")
        client.post(f"/coach/relationships/{rel_id}/end", headers=_auth(coach["access_token"]))

        assert (
            client.get("/coaching/chat/unread", headers=_auth(trainee["access_token"]))
            .json()["total"]
            == 0
        )

    def test_user_without_coaches_has_an_empty_summary(self) -> None:
        user = _new_user("solo")
        r = client.get("/coaching/chat/unread", headers=_auth(user["access_token"]))
        assert r.status_code == 200
        assert r.json() == {"total": 0, "threads": []}


# ---------------------------------------------------------------------------
# Push is best-effort
# ---------------------------------------------------------------------------


class TestChatPushIsBestEffort:
    def test_message_is_saved_when_push_is_not_configured(self, monkeypatch) -> None:
        from dataclasses import replace

        from app.api.routes import coach as coach_routes

        monkeypatch.setattr(
            coach_routes,
            "settings",
            replace(coach_routes.settings, vapid_private_key="", vapid_subject=""),
        )

        coach, trainee, rel_id = _pair()
        r = _send(coach["access_token"], rel_id, "בלי התראות")
        assert r.status_code == 201, r.text

        messages = client.get(
            f"/coaching/chat/{rel_id}/messages", headers=_auth(trainee["access_token"])
        ).json()
        assert [m["body"] for m in messages] == ["בלי התראות"]

    def test_message_is_saved_when_push_delivery_raises(self, monkeypatch) -> None:
        from dataclasses import replace

        import pywebpush

        from app.api.routes import coach as coach_routes
        from app.db import models as db_models

        monkeypatch.setattr(
            coach_routes,
            "settings",
            replace(
                coach_routes.settings,
                vapid_private_key="test-key",
                vapid_subject="mailto:test@example.com",
            ),
        )

        coach, trainee, rel_id = _pair()

        # A device subscription that the push service rejects.
        from app.db.database import SessionLocal

        db = SessionLocal()
        db.add(
            db_models.PushSubscription(
                user_id=trainee["id"],
                endpoint="https://push.example.invalid/abc",
                p256dh="x" * 20,
                auth="y" * 10,
            )
        )
        db.commit()
        db.close()

        def _boom(*_args, **_kwargs):
            raise pywebpush.WebPushException("push service said no")

        monkeypatch.setattr(pywebpush, "webpush", _boom)

        r = _send(coach["access_token"], rel_id, "הפוש נכשל אבל ההודעה נשמרה")
        assert r.status_code == 201, r.text

        messages = client.get(
            f"/coaching/chat/{rel_id}/messages", headers=_auth(trainee["access_token"])
        ).json()
        assert messages[-1]["body"] == "הפוש נכשל אבל ההודעה נשמרה"
