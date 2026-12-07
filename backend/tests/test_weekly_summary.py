"""Sunday weekly recap: numbers, best/worst day and one tip."""

from __future__ import annotations

import datetime
import json
import uuid

import pytest

from app.api.routes import push
from app.db.database import SessionLocal
from app.db.models import PushSubscription, User, UserData
from app.services.weekly_summary import build_weekly_summary, collect_week

SUNDAY = datetime.date(2026, 12, 6)  # the run day; the week is Sun Nov 29 .. Sat Dec 5


def day(offset: int, kcal: float, protein: float, target: float = 2000.0) -> dict:
    d = SUNDAY - datetime.timedelta(days=offset)
    return {
        "date": d.isoformat(),
        "targetCalories": target,
        "entries": [{"calories": kcal, "protein": protein}],
    }


def full_week(kcal=2000, protein=130):
    return [day(i, kcal, protein) for i in range(1, 8)]


class TestCollectWeek:
    def test_only_last_seven_days_before_today(self):
        hist = [day(1, 1800, 100), day(7, 1900, 100), day(8, 1700, 100), day(0, 500, 10)]
        assert len(collect_week(hist, None, SUNDAY)) == 2

    def test_tracker_blob_counts_when_not_yet_rolled_into_history(self):
        tracker = day(1, 2100, 90)
        assert len(collect_week([], tracker, SUNDAY)) == 1

    def test_ignores_garbage(self):
        assert collect_week([None, {"date": 5}, {"date": "nope"}], "x", SUNDAY) == {}
        assert collect_week("x", None, SUNDAY) == {}


class TestBuild:
    def test_balanced_week(self):
        title, body = build_weekly_summary(full_week(), None, SUNDAY)
        assert "סיכום שבועי" in title
        assert "ממוצע 2,000" in body and "מתוך 2,000" in body
        assert "חלבון ביעד ב-7 מתוך 7" in body
        assert "שבוע מאוזן" in body

    def test_best_and_worst_day_named(self):
        hist = full_week()
        hist[0] = day(1, 3000, 130)  # Saturday way over
        hist[1] = day(2, 2005, 130)  # Friday spot on
        _, body = build_weekly_summary(hist, None, SUNDAY)
        assert "הכי רחוק: יום שבת" in body

    def test_over_target_tip(self):
        _, body = build_weekly_summary(full_week(kcal=2600), None, SUNDAY)
        assert "מעל היעד" in body

    def test_under_target_tip(self):
        _, body = build_weekly_summary(full_week(kcal=1400), None, SUNDAY)
        assert "נמוך משמעותית" in body

    def test_low_protein_generic_tip(self):
        _, body = build_weekly_summary(full_week(protein=40), None, SUNDAY)
        assert "חלבון" in body and "ארוחת בוקר" in body

    def test_low_protein_on_weekends_tip(self):
        hist = []
        for i in range(1, 8):
            d = SUNDAY - datetime.timedelta(days=i)
            weekend = d.weekday() in (4, 5)
            hist.append(day(i, 2000, 20 if weekend else 125))
        _, body = build_weekly_summary(hist, None, SUNDAY)
        assert "סופי שבוע" in body

    def test_few_days_asks_to_log_more(self):
        _, body = build_weekly_summary([day(1, 1900, 100), day(2, 2000, 110)], None, SUNDAY)
        assert "נרשמו 2 ימים" in body

    def test_nearly_empty_week(self):
        _, none = build_weekly_summary([], None, SUNDAY)
        assert "אפס ימים" in none
        _, one = build_weekly_summary([day(1, 1900, 100)], None, SUNDAY)
        assert "יום אחד" in one

    def test_uses_fallback_target_when_day_has_none(self):
        hist = [day(i, 1800, 100, target=0) for i in range(1, 6)]
        _, body = build_weekly_summary(hist, None, SUNDAY, fallback_target=1800)
        assert "מתוך 1,800" in body


@pytest.fixture()
def db():
    session = SessionLocal()
    yield session
    session.rollback()
    session.close()


def test_message_for_user_reads_history_and_protein_target(db):
    uid = str(uuid.uuid4())
    db.add(User(id=uid, email=f"{uid}@t.test", username=uid[:12], hashed_password="x"))
    db.flush()
    today = datetime.date.today()
    hist = [
        {
            "date": (today - datetime.timedelta(days=i)).isoformat(),
            "targetCalories": 2000,
            "entries": [{"calories": 2000, "protein": 50}],
        }
        for i in range(1, 8)
    ]
    db.add(UserData(user_id=uid, key="history", value_json=json.dumps(hist)))
    db.add(UserData(user_id=uid, key="settings", value_json=json.dumps({"macroTargets": {"protein": 50, "carbs": 1, "fat": 1}})))
    db.commit()
    title, body = push.weekly_summary_message(db, uid)
    assert "חלבון ביעד ב-7 מתוך 7" in body  # custom 50 g target is met


def test_message_for_user_without_data_is_the_gentle_nudge(db):
    uid = str(uuid.uuid4())
    db.add(User(id=uid, email=f"{uid}@t.test", username=uid[:12], hashed_password="x"))
    db.commit()
    _, body = push.weekly_summary_message(db, uid)
    assert "אפס ימים" in body
