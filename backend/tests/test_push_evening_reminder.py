"""Smart evening push: skip when the day looks logged, say what is missing otherwise."""

from __future__ import annotations

import datetime
import json
import uuid

import pytest

from app.api.routes import push
from app.db.database import SessionLocal
from app.db.models import PushSubscription, User, UserData

TODAY = datetime.date.today().isoformat()


class TestEveningMessage:
    def test_skips_when_day_is_mostly_logged(self):
        assert push.evening_reminder_message((1700, 2000)) is None
        assert push.evening_reminder_message((2000, 2000)) is None
        assert push.evening_reminder_message((2600, 2000)) is None

    def test_threshold_is_80_percent(self):
        assert push.evening_reminder_message((1600, 2000)) is None
        assert push.evening_reminder_message((1599, 2000)) is not None

    def test_nothing_logged_message(self):
        title, body = push.evening_reminder_message((0, 2000))
        assert "עוד לא נרשם" in title

    def test_partial_message_has_numbers(self):
        title, body = push.evening_reminder_message((900.4, 2000))
        assert "900" in body and "2000" in body

    def test_unknown_target_falls_back_to_generic_nudge(self):
        assert push.evening_reminder_message((0, 0)) is not None
        assert push.evening_reminder_message((5000, 0)) is not None


@pytest.fixture()
def db():
    session = SessionLocal()
    yield session
    session.rollback()
    session.close()


def _user_with_tracker(db, blob):
    uid = str(uuid.uuid4())
    db.add(User(id=uid, email=f"{uid}@t.test", username=uid[:12], hashed_password="x"))
    db.flush()
    db.add(PushSubscription(user_id=uid, endpoint=f"https://push.test/{uid}", p256dh="k", auth="a"))
    if blob is not None:
        db.add(UserData(user_id=uid, key="tracker", value_json=json.dumps(blob)))
    db.commit()
    return uid


class TestTodayProgress:
    def test_sums_today_entries(self, db):
        uid = _user_with_tracker(
            db,
            {"date": TODAY, "targetCalories": 2000, "entries": [{"calories": 300}, {"calories": 450.5}]},
        )
        assert push._today_progress(db, uid) == (750.5, 2000.0)

    def test_stale_day_counts_as_zero(self, db):
        uid = _user_with_tracker(
            db, {"date": "2000-01-01", "targetCalories": 1800, "entries": [{"calories": 900}]}
        )
        assert push._today_progress(db, uid) == (0.0, 1800.0)

    def test_no_tracker_returns_none(self, db):
        assert push._today_progress(db, _user_with_tracker(db, None)) is None

    def test_garbage_values_are_ignored(self, db):
        uid = _user_with_tracker(
            db,
            {"date": TODAY, "targetCalories": "x", "entries": [{"calories": "9"}, {"calories": -5}, 7, {"calories": True}]},
        )
        assert push._today_progress(db, uid) == (0.0, 0.0)


class TestCronRoute:
    def test_only_users_who_need_a_nudge_get_one(self, db, monkeypatch):
        db.query(PushSubscription).delete()
        db.commit()
        done = _user_with_tracker(db, {"date": TODAY, "targetCalories": 2000, "entries": [{"calories": 1900}]})
        partial = _user_with_tracker(db, {"date": TODAY, "targetCalories": 2000, "entries": [{"calories": 400}]})
        empty = _user_with_tracker(db, {"date": TODAY, "targetCalories": 2000, "entries": []})
        never = _user_with_tracker(db, None)
        sent_to: dict[str, str] = {}

        def fake_send(sub, title, body, tag="x"):
            sent_to[sub.user_id] = body
            return True

        monkeypatch.setattr(push, "_send_push", fake_send)
        result = push.cron_evening_reminder(db=db)
        assert result == {"sent": 2, "failed": 0, "skipped": 2}
        assert set(sent_to) == {partial, empty}
        assert "400" in sent_to[partial]
        assert done not in sent_to and never not in sent_to
