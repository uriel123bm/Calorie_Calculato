"""Tests for the coach "today" overview, invitation links and goal notices."""
from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app.main import create_app

app = create_app()
client = TestClient(app, raise_server_exceptions=True)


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


def _active_pair() -> tuple[dict, dict]:
    coach = _new_user("coach")
    trainee = _new_user("trainee")
    client.post("/coach/profile", json={}, headers=_auth(coach["access_token"]))
    inv = client.post(
        "/coach/invitations",
        json={"trainee_email": trainee["email"]},
        headers=_auth(coach["access_token"]),
    )
    assert inv.status_code == 201, inv.text
    acc = client.post(
        f"/trainee/invitations/{inv.json()['id']}/accept",
        headers=_auth(trainee["access_token"]),
    )
    assert acc.status_code == 200, acc.text
    return coach, trainee


def _today(offset_days: int = 0) -> str:
    return (datetime.now(timezone.utc) + timedelta(days=offset_days)).strftime("%Y-%m-%d")


class TestInviteLink:
    def test_create_returns_a_token_and_link_resolves(self) -> None:
        coach = _new_user("coach")
        trainee = _new_user("trainee")
        client.post("/coach/profile", json={}, headers=_auth(coach["access_token"]))

        created = client.post(
            "/coach/invitations",
            json={"trainee_email": trainee["email"], "message": "בוא נתחיל"},
            headers=_auth(coach["access_token"]),
        )
        assert created.status_code == 201, created.text
        token = created.json()["token"]
        assert token

        resolved = client.get(
            f"/trainee/invitations/by-token/{token}",
            headers=_auth(trainee["access_token"]),
        )
        assert resolved.status_code == 200, resolved.text
        body = resolved.json()
        assert body["id"] == created.json()["id"]
        assert body["coach_username"] == coach["username"]
        assert body["status"] == "pending"

    def test_token_is_not_returned_when_listing(self) -> None:
        coach, trainee = _active_pair()
        listed = client.get("/trainee/invitations", headers=_auth(trainee["access_token"]))
        assert listed.status_code == 200
        assert all(item.get("token") in (None, "") for item in listed.json())

    def test_link_does_not_resolve_for_another_account(self) -> None:
        coach = _new_user("coach")
        trainee = _new_user("trainee")
        stranger = _new_user("stranger")
        client.post("/coach/profile", json={}, headers=_auth(coach["access_token"]))
        created = client.post(
            "/coach/invitations",
            json={"trainee_email": trainee["email"]},
            headers=_auth(coach["access_token"]),
        )
        token = created.json()["token"]

        r = client.get(
            f"/trainee/invitations/by-token/{token}",
            headers=_auth(stranger["access_token"]),
        )
        assert r.status_code == 403
        assert trainee["email"] in r.json()["detail"]

    def test_unknown_token_is_404(self) -> None:
        trainee = _new_user("trainee")
        r = client.get(
            "/trainee/invitations/by-token/not-a-real-token",
            headers=_auth(trainee["access_token"]),
        )
        assert r.status_code == 404

    def test_duplicate_pending_invite_is_still_rejected(self) -> None:
        coach = _new_user("coach")
        trainee = _new_user("trainee")
        client.post("/coach/profile", json={}, headers=_auth(coach["access_token"]))
        first = client.post(
            "/coach/invitations",
            json={"trainee_email": trainee["email"]},
            headers=_auth(coach["access_token"]),
        )
        assert first.status_code == 201
        second = client.post(
            "/coach/invitations",
            json={"trainee_email": trainee["email"]},
            headers=_auth(coach["access_token"]),
        )
        assert second.status_code == 409


class TestTraineeOverview:
    def test_overview_returns_tracker_and_trimmed_history(self) -> None:
        coach, trainee = _active_pair()
        pushed = client.put(
            "/sync",
            headers=_auth(trainee["access_token"]),
            json={
                "tracker": {
                    "date": _today(),
                    "targetCalories": 2100,
                    "stepsToday": 4200,
                    "entries": [
                        {"id": "m1", "name": "יוגורט", "calories": 300, "protein": 25, "carbohydrates": 20, "fat": 8}
                    ],
                },
                "history": [
                    {
                        "date": _today(-1),
                        "targetCalories": 2100,
                        "entries": [
                            {"id": "m2", "name": "טונה", "calories": 500, "protein": 40, "carbohydrates": 0, "fat": 10}
                        ],
                    },
                    {
                        "date": _today(-40),
                        "targetCalories": 2100,
                        "entries": [
                            {"id": "m3", "name": "עוגה", "calories": 900, "protein": 5, "carbohydrates": 90, "fat": 40}
                        ],
                    },
                ],
            },
        )
        assert pushed.status_code == 200, pushed.text

        r = client.get("/coach/trainees/overview", headers=_auth(coach["access_token"]))
        assert r.status_code == 200, r.text
        rows = r.json()
        assert len(rows) == 1
        row = rows[0]
        assert row["trainee_id"] == trainee["id"]
        assert "יוגורט" in row["tracker"]
        assert "טונה" in row["recent_history"]
        assert "עוגה" not in row["recent_history"]
        assert row["updated_at"] is not None
        assert row["goals"] == []

    def test_overview_includes_relationship_goals(self) -> None:
        coach, trainee = _active_pair()
        proposed = client.post(
            f"/coach/trainees/{trainee['id']}/goals",
            json={"goal_type": "calories", "target_value": 2000, "unit": "kcal"},
            headers=_auth(coach["access_token"]),
        )
        assert proposed.status_code == 201, proposed.text

        rows = client.get("/coach/trainees/overview", headers=_auth(coach["access_token"])).json()
        assert rows[0]["goals"][0]["goal_type"] == "calories"
        assert rows[0]["goals"][0]["status"] == "proposed"

    def test_overview_requires_a_coach_profile(self) -> None:
        user = _new_user("plain")
        r = client.get("/coach/trainees/overview", headers=_auth(user["access_token"]))
        assert r.status_code == 403

    def test_overview_drops_removed_trainees(self) -> None:
        coach, trainee = _active_pair()
        rows = client.get("/coach/trainees/overview", headers=_auth(coach["access_token"])).json()
        rel_id = rows[0]["relationship_id"]
        assert client.post(
            f"/coach/relationships/{rel_id}/end", headers=_auth(coach["access_token"])
        ).status_code == 204
        rows = client.get("/coach/trainees/overview", headers=_auth(coach["access_token"])).json()
        assert rows == []


class TestGoalNotices:
    def _propose(self, coach: dict, trainee: dict) -> str:
        r = client.post(
            f"/coach/trainees/{trainee['id']}/goals",
            json={"goal_type": "protein", "target_value": 150, "unit": "g"},
            headers=_auth(coach["access_token"]),
        )
        assert r.status_code == 201, r.text
        return r.json()["id"]

    def test_accepting_a_goal_notifies_the_coach(self) -> None:
        coach, trainee = _active_pair()
        goal_id = self._propose(coach, trainee)
        assert client.post(
            f"/trainee/goals/{goal_id}/accept", headers=_auth(trainee["access_token"])
        ).status_code == 204

        notices = client.get("/coaching/goal-notices", headers=_auth(coach["access_token"]))
        assert notices.status_code == 200, notices.text
        body = notices.json()
        assert len(body) == 1
        assert body[0]["kind"] == "goal_accepted"
        assert body[0]["trainee_username"] == trainee["username"]
        assert body[0]["goal_type"] == "protein"
        assert body[0]["target_value"] == 150

    def test_rejecting_a_goal_notifies_the_coach(self) -> None:
        coach, trainee = _active_pair()
        goal_id = self._propose(coach, trainee)
        assert client.post(
            f"/trainee/goals/{goal_id}/reject", headers=_auth(trainee["access_token"])
        ).status_code == 204

        body = client.get("/coaching/goal-notices", headers=_auth(coach["access_token"])).json()
        assert [n["kind"] for n in body] == ["goal_rejected"]

    def test_acknowledging_a_notice_clears_it(self) -> None:
        coach, trainee = _active_pair()
        goal_id = self._propose(coach, trainee)
        client.post(f"/trainee/goals/{goal_id}/accept", headers=_auth(trainee["access_token"]))
        notice = client.get("/coaching/goal-notices", headers=_auth(coach["access_token"])).json()[0]

        ack = client.post(
            f"/coaching/goal-notices/{notice['id']}/ack", headers=_auth(coach["access_token"])
        )
        assert ack.status_code == 204
        assert client.get("/coaching/goal-notices", headers=_auth(coach["access_token"])).json() == []

    def test_another_user_cannot_see_or_ack_the_notice(self) -> None:
        coach, trainee = _active_pair()
        stranger = _new_user("stranger")
        goal_id = self._propose(coach, trainee)
        client.post(f"/trainee/goals/{goal_id}/accept", headers=_auth(trainee["access_token"]))
        notice = client.get("/coaching/goal-notices", headers=_auth(coach["access_token"])).json()[0]

        assert client.get("/coaching/goal-notices", headers=_auth(stranger["access_token"])).json() == []
        r = client.post(
            f"/coaching/goal-notices/{notice['id']}/ack", headers=_auth(stranger["access_token"])
        )
        assert r.status_code == 404
