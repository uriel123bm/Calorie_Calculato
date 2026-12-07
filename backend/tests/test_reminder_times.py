"""User-chosen reminder hours: sanitising, due-time logic and dispatch."""

from __future__ import annotations

import datetime
import json
import uuid

import pytest

from app.api.routes import push
from app.api.routes.sync import _coerce_settings
from app.db.database import SessionLocal
from app.db.models import PushSubscription, User, UserData
from app.services.reminders import DEFAULT_HOURS, due_kinds, israel_now, sanitize_reminder_times

TODAY = datetime.date.today().isoformat()
IL = datetime.timezone(datetime.timedelta(hours=2))


def _at(hour: int, weekday_date: str = "2026-12-07") -> datetime.datetime:
    # 2026-12-07 is a Monday, 2026-12-06 a Sunday.
    y, m, d = map(int, weekday_date.split("-"))
    return datetime.datetime(y, m, d, hour, 5, tzinfo=IL)


class TestSanitize:
    def test_keeps_valid_hours(self):
        assert sanitize_reminder_times({"meals": 13, "water": 0, "evening": 23}) == {
            "meals": 13,
            "water": 0,
            "evening": 23,
        }

    def test_drops_bad_values_and_unknown_kinds(self):
        raw = {"meals": 24, "water": -1, "evening": "9", "vitamins": True, "weekly": 7.5, "nope": 5}
        assert sanitize_reminder_times(raw) == {}

    def test_non_dict(self):
        assert sanitize_reminder_times(None) == {}
        assert sanitize_reminder_times([1, 2]) == {}

    def test_defaults_are_valid_hours(self):
        assert sanitize_reminder_times(DEFAULT_HOURS) == DEFAULT_HOURS

    def test_settings_blob_keeps_reminder_times(self):
        cleaned = _coerce_settings({"theme": "dark", "reminderTimes": {"meals": 14, "x": 3}})
        assert cleaned == {"theme": "dark", "reminderTimes": {"meals": 14}}

    def test_settings_blob_with_only_bad_times_is_dropped(self):
        assert _coerce_settings({"reminderTimes": {"meals": 99}}) is None


class TestDueKinds:
    def test_matches_current_hour_only(self):
        times = {"meals": 13, "water": 20}
        assert due_kinds(times, _at(13)) == ["meals"]
        assert due_kinds(times, _at(20)) == ["water"]
        assert due_kinds(times, _at(9)) == []

    def test_weekly_only_on_sunday(self):
        assert due_kinds({"weekly": 8}, _at(8, "2026-12-06")) == ["weekly"]
        assert due_kinds({"weekly": 8}, _at(8, "2026-12-07")) == []

    def test_israel_now_converts_utc(self):
        utc = datetime.datetime(2026, 12, 7, 10, 0, tzinfo=datetime.timezone.utc)
        assert israel_now(utc).hour == 12  # winter time, UTC+2


@pytest.fixture()
def db():
    session = SessionLocal()
    yield session
    session.rollback()
    session.close()


def _user(db, settings=None, tracker=None, water=None, vitamins=None):
    uid = str(uuid.uuid4())
    db.add(User(id=uid, email=f"{uid}@t.test", username=uid[:12], hashed_password="x"))
    db.flush()
    db.add(PushSubscription(user_id=uid, endpoint=f"https://push.test/{uid}", p256dh="k", auth="a"))
    for key, blob in (("settings", settings), ("tracker", tracker), ("water", water), ("vitamins_config", vitamins)):
        if blob is not None:
            db.add(UserData(user_id=uid, key=key, value_json=json.dumps(blob)))
    db.commit()
    return uid


class _Recorder:
    def __init__(self):
        self.calls: list[tuple[str, str]] = []

    def __call__(self, sub, title, body, tag):
        self.calls.append((sub.user_id, tag))
        return True


class TestDispatch:
    def test_sends_at_chosen_hour(self, db):
        uid = _user(db, settings={"reminderTimes": {"meals": 14}})
        rec = _Recorder()
        push.run_dispatch(db, _at(14), send=rec)
        assert (uid, "meal-reminder") in rec.calls

    def test_silent_at_other_hours(self, db):
        uid = _user(db, settings={"reminderTimes": {"meals": 14}})
        rec = _Recorder()
        push.run_dispatch(db, _at(15), send=rec)
        assert all(u != uid for u, _ in rec.calls)

    def test_skips_when_meals_already_logged(self, db):
        uid = _user(
            db,
            settings={"reminderTimes": {"meals": 14}},
            tracker={"date": TODAY, "entries": [{"calories": 100}]},
        )
        rec = _Recorder()
        result = push.run_dispatch(db, _at(14), send=rec)
        assert all(u != uid for u, _ in rec.calls)
        assert result["skipped"] >= 1

    def test_users_without_custom_times_are_not_dispatched(self, db):
        uid = _user(db, settings={"theme": "dark"})
        rec = _Recorder()
        for hour in range(24):
            push.run_dispatch(db, _at(hour), send=rec)
        assert all(u != uid for u, _ in rec.calls)

    def test_evening_skipped_when_goal_reached(self, db):
        uid = _user(
            db,
            settings={"reminderTimes": {"evening": 21}},
            tracker={"date": TODAY, "targetCalories": 2000, "entries": [{"calories": 1900}]},
        )
        rec = _Recorder()
        push.run_dispatch(db, _at(21), send=rec)
        assert all(u != uid for u, _ in rec.calls)

    def test_vitamins_need_config(self, db):
        without = _user(db, settings={"reminderTimes": {"vitamins": 7}})
        with_cfg = _user(db, settings={"reminderTimes": {"vitamins": 7}}, vitamins=[{"id": "a"}])
        rec = _Recorder()
        push.run_dispatch(db, _at(7), send=rec)
        users = {u for u, _ in rec.calls}
        assert with_cfg in users and without not in users


class TestDailyCronsRespectCustomTimes:
    def test_meal_cron_skips_customised_user(self, db, monkeypatch):
        uid = _user(db, settings={"reminderTimes": {"meals": 14}})
        sent: list[str] = []
        monkeypatch.setattr(push, "_send_push", lambda sub, **kw: sent.append(sub.user_id) or True)
        push.cron_meal_reminder(db)
        assert uid not in sent

    def test_meal_cron_still_reaches_default_user(self, db, monkeypatch):
        uid = _user(db, settings={"theme": "dark"})
        sent: list[str] = []
        monkeypatch.setattr(push, "_send_push", lambda sub, **kw: sent.append(sub.user_id) or True)
        push.cron_meal_reminder(db)
        assert uid in sent
