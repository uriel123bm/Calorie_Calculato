"""
Web Push notification endpoints.

POST   /push/subscribe              — save / update subscription for the authenticated user
DELETE /push/unsubscribe            — remove subscription by endpoint
POST   /push/send-test              — authenticated: send one test push to user's first subscription
GET    /push/vapid-public-key       — return the VAPID public key for the client
GET    /push/cron/vitamin-reminder  — 08:00 IL — remind users to take vitamins
GET    /push/cron/meal-reminder     — 12:00 IL — remind users to log meals if empty
GET    /push/cron/water-reminder    — 16:00 IL — remind users to log water if empty
GET    /push/cron/evening-reminder  — 20:00 IL — evening nudge to complete the journal
GET    /push/cron/weekly-summary    — Sunday 08:00 IL — weekly activity summary
GET    /push/cron/dispatch          — hourly — reminders at the hour the user chose
"""
from __future__ import annotations

import hmac
import json
import logging
from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from pydantic import BaseModel
from pywebpush import WebPushException, webpush
from sqlalchemy.orm import Session

from app.api.routes.auth import get_current_user
from app.core.config import settings
from app.db.database import get_db
from app.db.models import PushSubscription, User, UserData
from app.services.reminders import due_kinds, israel_now, sanitize_reminder_times
from app.services.weekly_summary import DEFAULT_PROTEIN_TARGET, build_weekly_summary

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/push", tags=["push"])


# ── Pydantic schemas ──────────────────────────────────────────────────────────

class SubscribeIn(BaseModel):
    endpoint: str
    p256dh: str
    auth: str


class UnsubscribeIn(BaseModel):
    endpoint: str


# ── Helpers ───────────────────────────────────────────────────────────────────

def _require_cron(
    x_cron_secret: Annotated[str | None, Header()] = None,
    authorization: Annotated[str | None, Header()] = None,
) -> None:
    """Dependency: reject cron endpoint calls that lack the shared secret.

    Accepts either ``X-Cron-Secret: <secret>`` (GitHub workflows, manual calls)
    or ``Authorization: Bearer <secret>`` (what Vercel Cron sends).
    """
    expected = settings.cron_secret
    if not expected:
        return  # secret not configured → open in dev
    candidates = []
    if x_cron_secret:
        candidates.append(x_cron_secret)
    if authorization and authorization.lower().startswith("bearer "):
        candidates.append(authorization[7:].strip())
    if not any(hmac.compare_digest(c.encode(), expected.encode()) for c in candidates):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid cron secret")


def _bucket_json(db: Session, user_id: str, key: str):
    row = db.query(UserData).filter(UserData.user_id == user_id, UserData.key == key).first()
    if not row:
        return None
    try:
        return json.loads(row.value_json)
    except Exception:
        return None


def weekly_summary_message(db: Session, user_id: str) -> tuple[str, str]:
    """Build the Sunday recap for one user from their synced history."""
    import datetime

    tracker = _bucket_json(db, user_id, "tracker")
    settings_blob = _bucket_json(db, user_id, "settings")
    protein = DEFAULT_PROTEIN_TARGET
    if isinstance(settings_blob, dict) and isinstance(settings_blob.get("macroTargets"), dict):
        value = settings_blob["macroTargets"].get("protein")
        if isinstance(value, (int, float)) and not isinstance(value, bool) and value > 0:
            protein = float(value)
    fallback = 0.0
    if isinstance(tracker, dict) and isinstance(tracker.get("targetCalories"), (int, float)):
        fallback = max(0.0, float(tracker["targetCalories"]))
    return build_weekly_summary(
        _bucket_json(db, user_id, "history"),
        tracker,
        datetime.date.today(),
        fallback_target=fallback,
        protein_target=protein,
    )


def _custom_times(db: Session, user_id: str) -> dict[str, int]:
    """Reminder hours the user picked in settings ({} when none)."""
    bucket = (
        db.query(UserData)
        .filter(UserData.user_id == user_id, UserData.key == "settings")
        .first()
    )
    if not bucket:
        return {}
    try:
        data = json.loads(bucket.value_json)
    except Exception:
        return {}
    if not isinstance(data, dict):
        return {}
    return sanitize_reminder_times(data.get("reminderTimes"))


def _has_vitamins(db: Session, user_id: str) -> bool:
    bucket = (
        db.query(UserData)
        .filter(UserData.user_id == user_id, UserData.key == "vitamins_config")
        .first()
    )
    if not bucket:
        return False
    try:
        return bool(json.loads(bucket.value_json))
    except Exception:
        return False


def _has_entries_today(db: Session, user_id: str) -> bool:
    """Return True if the user has at least one food entry logged for today."""
    import datetime
    today = datetime.date.today().isoformat()
    bucket = (
        db.query(UserData)
        .filter(UserData.user_id == user_id, UserData.key == "tracker")
        .first()
    )
    if not bucket:
        return False
    try:
        data = json.loads(bucket.value_json)
        # tracker blob: {"date": "YYYY-MM-DD", "entries": [...], ...}
        if isinstance(data, dict):
            return data.get("date") == today and len(data.get("entries", [])) > 0
    except Exception:
        pass
    return False


def _today_progress(db: Session, user_id: str) -> tuple[float, float] | None:
    """Return (calories logged today, daily target) from the synced tracker blob.

    None when the user has no tracker data yet. Calories count as 0 when the
    stored day is not today (the blob still holds an older day).
    """
    import datetime
    today = datetime.date.today().isoformat()
    bucket = (
        db.query(UserData)
        .filter(UserData.user_id == user_id, UserData.key == "tracker")
        .first()
    )
    if not bucket:
        return None
    try:
        data = json.loads(bucket.value_json)
    except Exception:
        return None
    if not isinstance(data, dict):
        return None
    target = data.get("targetCalories")
    target_f = float(target) if isinstance(target, (int, float)) and not isinstance(target, bool) else 0.0
    calories = 0.0
    if data.get("date") == today:
        for entry in data.get("entries", []):
            if isinstance(entry, dict):
                value = entry.get("calories")
                if isinstance(value, (int, float)) and not isinstance(value, bool) and value > 0:
                    calories += float(value)
    return calories, max(0.0, target_f)


# Skip the evening nudge once the day looks logged (>= this share of the goal).
EVENING_DONE_RATIO = 0.8


def evening_reminder_message(progress: tuple[float, float]) -> tuple[str, str] | None:
    """Pick the evening push text, or None when the day already looks complete."""
    calories, target = progress
    if target <= 0:
        return (
            "🌙 סיכום יום — הוספת הכל?",
            "לפני שישנים — האם סיימת לרשום את כל הארוחות של היום?",
        )
    if calories >= target * EVENING_DONE_RATIO:
        return None
    if calories <= 0:
        return (
            "🌙 עוד לא נרשם כלום היום",
            "לפני שהיום נגמר — הוסף את מה שאכלת, זה לוקח רגע.",
        )
    return (
        "🌙 שכחת משהו?",
        f"נרשמו {round(calories)} מתוך {round(target)} קלוריות להיום — חסר משהו ביומן?",
    )


def _reached_water_goal_today(db: Session, user_id: str) -> bool:
    """Return True if the user has reached their daily water goal today."""
    import datetime
    today = datetime.date.today().isoformat()
    bucket = (
        db.query(UserData)
        .filter(UserData.user_id == user_id, UserData.key == "water")
        .first()
    )
    if not bucket:
        return False
    try:
        data = json.loads(bucket.value_json)
        # water blob: {"date": "YYYY-MM-DD", "entries": [{"amountMl": ...}], "goalMl": ...}
        if isinstance(data, dict) and data.get("date") == today:
            entries = data.get("entries", [])
            total_ml = sum(e.get("amountMl", 0) for e in entries if isinstance(e, dict))
            goal_ml = data.get("goalMl", 2000)
            return total_ml >= goal_ml
    except Exception:
        pass
    return False


def _send_push(sub: PushSubscription, title: str, body: str, tag: str = "calorie-reminder") -> bool:
    """Send a single web push. Returns True on success."""
    if not settings.vapid_private_key or not settings.vapid_subject:
        logger.warning("VAPID not configured — skipping push")
        return False
    try:
        webpush(
            subscription_info={
                "endpoint": sub.endpoint,
                "keys": {"p256dh": sub.p256dh, "auth": sub.auth},
            },
            data=json.dumps({"title": title, "body": body, "tag": tag}),
            vapid_private_key=settings.vapid_private_key,
            vapid_claims={"sub": settings.vapid_subject},
        )
        return True
    except WebPushException as exc:
        logger.warning("Push failed for endpoint %s: %s", sub.endpoint[:40], exc)
        return False


# ── Routes ────────────────────────────────────────────────────────────────────

@router.get("/vapid-public-key")
def vapid_public_key() -> dict[str, str]:
    # ללקוח נדרשת המפתח הציבורי; לשרת נדרש המפתח הפרטי לשילוח — אחרת ההרשמה תיראה תקינה אבל אין מה לשגר
    if not settings.vapid_public_key or not settings.vapid_private_key:
        raise HTTPException(
            status_code=503,
            detail="Push not configured — set VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY in backend .env",
        )
    return {"public_key": settings.vapid_public_key}


@router.post("/send-test")
def push_send_test(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Session = Depends(get_db),
) -> dict[str, bool | str]:
    """שגר התראת Web Push למנוי הראשון של המשתמש (לאבחון הגדרות VAPID + SW)."""
    if not settings.vapid_private_key or not settings.vapid_public_key:
        raise HTTPException(
            status_code=503,
            detail="VAPID keys missing on server — check backend .env",
        )
    sub = (
        db.query(PushSubscription)
        .filter(PushSubscription.user_id == current_user.id)
        .first()
    )
    if sub is None:
        return {"ok": False, "detail": "no_subscription"}
    ok = _send_push(
        sub,
        title="בדיקת התראות",
        body="אם הגעת לכאן — Web Push וההגדרות אצל השרת עובדות.",
        tag="push-self-test",
    )
    return {"ok": ok, "detail": "sent" if ok else "send_failed"}


@router.post("/subscribe", status_code=status.HTTP_204_NO_CONTENT)
def subscribe(
    body: SubscribeIn,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Session = Depends(get_db),
) -> None:
    existing = (
        db.query(PushSubscription)
        .filter(PushSubscription.endpoint == body.endpoint)
        .first()
    )
    if existing:
        existing.p256dh = body.p256dh
        existing.auth = body.auth
        existing.user_id = current_user.id
    else:
        db.add(
            PushSubscription(
                user_id=current_user.id,
                endpoint=body.endpoint,
                p256dh=body.p256dh,
                auth=body.auth,
            )
        )
    db.commit()


@router.delete("/unsubscribe", status_code=status.HTTP_204_NO_CONTENT)
def unsubscribe(
    body: UnsubscribeIn,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Session = Depends(get_db),
) -> None:
    db.query(PushSubscription).filter(
        PushSubscription.endpoint == body.endpoint,
        PushSubscription.user_id == current_user.id,
    ).delete()
    db.commit()


@router.get("/cron/vitamin-reminder", dependencies=[Depends(_require_cron)])
def cron_vitamin_reminder(db: Session = Depends(get_db)) -> dict[str, int]:
    """Send a vitamin reminder to every subscribed user that has vitamins configured."""
    subs = db.query(PushSubscription).all()
    sent = failed = skipped = 0
    for sub in subs:
        if "vitamins" in _custom_times(db, sub.user_id):
            skipped += 1  # handled by /cron/dispatch at the hour they chose
            continue
        # Only notify users who have vitamins configured.
        bucket = (
            db.query(UserData)
            .filter(UserData.user_id == sub.user_id, UserData.key == "vitamins_config")
            .first()
        )
        if bucket:
            try:
                data = json.loads(bucket.value_json)
            except Exception:
                data = []
            if not data:
                skipped += 1
                continue
        else:
            skipped += 1
            continue

        ok = _send_push(
            sub,
            title="⏰ זמן ויטמינים!",
            body="זכור לקחת את הויטמינים ותוספי התזונה שלך להיום.",
        )
        if ok:
            sent += 1
        else:
            failed += 1

    return {"sent": sent, "failed": failed, "skipped": skipped}


@router.get("/cron/meal-reminder", dependencies=[Depends(_require_cron)])
def cron_meal_reminder(db: Session = Depends(get_db)) -> dict[str, int]:
    """12:00 IL — remind users who have not logged any food today."""
    subs = db.query(PushSubscription).all()
    sent = failed = skipped = 0
    for sub in subs:
        if "meals" in _custom_times(db, sub.user_id):
            skipped += 1  # handled by /cron/dispatch at the hour they chose
            continue
        if _has_entries_today(db, sub.user_id):
            skipped += 1
            continue
        ok = _send_push(
            sub,
            title="🍽️ זכרת לרשום את הארוחות?",
            body="פתח את היומן והוסף את מה שאכלת היום — זה לוקח שניות!",
            tag="meal-reminder",
        )
        if ok:
            sent += 1
        else:
            failed += 1
    return {"sent": sent, "failed": failed, "skipped": skipped}


@router.get("/cron/water-reminder", dependencies=[Depends(_require_cron)])
def cron_water_reminder(db: Session = Depends(get_db)) -> dict[str, int]:
    """20:30 IL — remind users who haven't reached their daily water goal."""
    subs = db.query(PushSubscription).all()
    sent = failed = skipped = 0
    for sub in subs:
        if "water" in _custom_times(db, sub.user_id):
            skipped += 1  # handled by /cron/dispatch at the hour they chose
            continue
        if _reached_water_goal_today(db, sub.user_id):
            skipped += 1
            continue
        ok = _send_push(
            sub,
            title="💧 עוד לא הגעת ליעד המים שלך!",
            body="שתה עוד קצת לפני השינה — גוף מימי ישן טוב יותר 😴",
            tag="water-reminder",
        )
        if ok:
            sent += 1
        else:
            failed += 1
    return {"sent": sent, "failed": failed, "skipped": skipped}


@router.get("/cron/evening-reminder", dependencies=[Depends(_require_cron)])
def cron_evening_reminder(db: Session = Depends(get_db)) -> dict[str, int]:
    """20:00 IL — evening nudge, skipped when the day already looks logged."""
    subs = db.query(PushSubscription).all()
    sent = failed = skipped = 0
    for sub in subs:
        if "evening" in _custom_times(db, sub.user_id):
            skipped += 1  # handled by /cron/dispatch at the hour they chose
            continue
        # Only remind users who have started tracking, and only when the day
        # does not already look logged.
        progress = _today_progress(db, sub.user_id)
        message = evening_reminder_message(progress) if progress is not None else None
        if message is None:
            skipped += 1
            continue
        title, body = message
        ok = _send_push(sub, title=title, body=body, tag="evening-reminder")
        if ok:
            sent += 1
        else:
            failed += 1
    return {"sent": sent, "failed": failed, "skipped": skipped}


@router.get("/cron/weekly-summary", dependencies=[Depends(_require_cron)])
def cron_weekly_summary(db: Session = Depends(get_db)) -> dict[str, int]:
    """Send a weekly activity summary to every subscribed user."""
    subs = db.query(PushSubscription).all()
    sent = failed = 0
    for sub in subs:
        if "weekly" in _custom_times(db, sub.user_id):
            continue  # handled by /cron/dispatch at the hour they chose
        title, body = weekly_summary_message(db, sub.user_id)
        ok = _send_push(sub, title=title, body=body, tag="weekly-summary")
        if ok:
            sent += 1
        else:
            failed += 1

    return {"sent": sent, "failed": failed}


def reminder_message(db: Session, user_id: str, kind: str) -> tuple[str, str, str] | None:
    """(title, body, tag) for one reminder kind, or None when it should be skipped."""
    if kind == "vitamins":
        if not _has_vitamins(db, user_id):
            return None
        return ("⏰ זמן ויטמינים!", "זכור לקחת את הויטמינים ותוספי התזונה שלך להיום.", "calorie-reminder")
    if kind == "meals":
        if _has_entries_today(db, user_id):
            return None
        return ("🍽️ זכרת לרשום את הארוחות?", "פתח את היומן והוסף את מה שאכלת היום — זה לוקח שניות!", "meal-reminder")
    if kind == "water":
        if _reached_water_goal_today(db, user_id):
            return None
        return ("💧 עוד לא הגעת ליעד המים שלך!", "שתה עוד קצת לפני השינה — גוף מימי ישן טוב יותר 😴", "water-reminder")
    if kind == "evening":
        progress = _today_progress(db, user_id)
        message = evening_reminder_message(progress) if progress is not None else None
        if message is None:
            return None
        return (message[0], message[1], "evening-reminder")
    if kind == "weekly":
        title, body = weekly_summary_message(db, user_id)
        return (title, body, "weekly-summary")
    return None


def run_dispatch(db: Session, now_il=None, send=None) -> dict[str, int]:
    """Send the reminders whose user-chosen hour is the current Israel hour."""
    send = send or _send_push
    now_il = israel_now(now_il)
    sent = failed = skipped = 0
    for sub in db.query(PushSubscription).all():
        for kind in due_kinds(_custom_times(db, sub.user_id), now_il):
            message = reminder_message(db, sub.user_id, kind)
            if message is None:
                skipped += 1
                continue
            title, body, tag = message
            if send(sub, title=title, body=body, tag=tag):
                sent += 1
            else:
                failed += 1
    return {"sent": sent, "failed": failed, "skipped": skipped}


@router.get("/cron/dispatch", dependencies=[Depends(_require_cron)])
def cron_dispatch(db: Session = Depends(get_db)) -> dict[str, int]:
    """Hourly — send reminders for users who picked their own time."""
    return run_dispatch(db)
