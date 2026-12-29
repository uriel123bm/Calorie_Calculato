"""Read/write helpers for the ``user_data`` buckets the bot needs.

The app keeps its state in JSON blobs per bucket (see ``api/routes/sync.py``),
so the bot writes through this module instead of touching the database
directly. Every function takes an explicit ``user_id`` — there is no ambient
"current user" here, which keeps the multi-tenant scoping obvious at each call.

Bucket shapes mirror the frontend types:
    tracker  {date, targetCalories, entries[{id,name,calories,protein,
              carbohydrates,fat,addedAt,lines?}], stepsToday?, stepsGoal?, deletedIds?}
    history  [tracker-shaped day logs]
    water    {date, entries[{addedAt, amountMl}], goalMl}
"""
from __future__ import annotations

import datetime
import json
import logging
import uuid
from typing import Any

from sqlalchemy.orm import Session

from app.db.models import UserData
from app.services.reminders import israel_now

logger = logging.getLogger(__name__)

TRACKER_KEY = "tracker"
HISTORY_KEY = "history"
WATER_KEY = "water"

# Same cap as the sync API, so the bot cannot write a blob the app then rejects.
MAX_BLOB_BYTES = 50_000
# Keeps the history blob under MAX_BLOB_BYTES for years of daily use.
MAX_HISTORY_DAYS = 400

DEFAULT_TARGET_CALORIES = 2000
DEFAULT_WATER_GOAL_ML = 3000
CUP_ML = 180


def today_local() -> datetime.date:
    """The app's "today" — Israel time, like the reminder scheduler."""
    return israel_now().date()


# ---------------------------------------------------------------------------
# Bucket access
# ---------------------------------------------------------------------------


def read_bucket(db: Session, user_id: str, key: str) -> Any | None:
    row = (
        db.query(UserData)
        .filter(UserData.user_id == user_id, UserData.key == key)
        .first()
    )
    if row is None:
        return None
    try:
        return json.loads(row.value_json)
    except (TypeError, ValueError):
        return None


def write_bucket(db: Session, user_id: str, key: str, value: Any) -> None:
    """Upsert one bucket for one user. Raises ``ValueError`` if it is too large."""
    value_json = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    if len(value_json.encode("utf-8")) > MAX_BLOB_BYTES:
        raise ValueError(f"bucket {key!r} is too large")

    row = (
        db.query(UserData)
        .filter(UserData.user_id == user_id, UserData.key == key)
        .first()
    )
    if row is None:
        db.add(UserData(user_id=user_id, key=key, value_json=value_json))
    else:
        row.value_json = value_json
    db.commit()


# ---------------------------------------------------------------------------
# Tracker
# ---------------------------------------------------------------------------


def _num(value: Any) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return 0.0
    number = float(value)
    if number != number or number in (float("inf"), float("-inf")):
        return 0.0
    return max(0.0, number)


def _empty_tracker(today: datetime.date, target_calories: float) -> dict[str, Any]:
    return {
        "date": today.isoformat(),
        "targetCalories": int(max(0, round(target_calories))) or DEFAULT_TARGET_CALORIES,
        "entries": [],
    }


def _archive_day(db: Session, user_id: str, day: dict[str, Any]) -> None:
    """Move a finished day into ``history`` so the week summary still sees it."""
    history = read_bucket(db, user_id, HISTORY_KEY)
    if not isinstance(history, list):
        history = []
    day_date = day.get("date")
    history = [item for item in history if isinstance(item, dict) and item.get("date") != day_date]
    history.append(day)
    history = sorted(
        [item for item in history if isinstance(item, dict) and isinstance(item.get("date"), str)],
        key=lambda item: item["date"],
    )[-MAX_HISTORY_DAYS:]
    try:
        write_bucket(db, user_id, HISTORY_KEY, history)
    except ValueError:
        # The history blob is full; dropping the archive is better than losing
        # the day the user is logging into now.
        logger.warning("history bucket full for user %s; skipped archiving %s", user_id, day_date)


def get_today_tracker(db: Session, user_id: str, today: datetime.date | None = None) -> dict[str, Any]:
    """Return today's tracker, rolling over a stale one (without writing)."""
    today = today or today_local()
    stored = read_bucket(db, user_id, TRACKER_KEY)
    if not isinstance(stored, dict) or stored.get("date") != today.isoformat():
        target = _num(stored.get("targetCalories")) if isinstance(stored, dict) else 0.0
        return _empty_tracker(today, target)
    entries = stored.get("entries")
    return {
        "date": today.isoformat(),
        "targetCalories": int(_num(stored.get("targetCalories"))) or DEFAULT_TARGET_CALORIES,
        "entries": [entry for entry in entries if isinstance(entry, dict)] if isinstance(entries, list) else [],
    }


def ensure_today_tracker(db: Session, user_id: str, today: datetime.date | None = None) -> dict[str, Any]:
    """Like ``get_today_tracker`` but persists the rollover."""
    today = today or today_local()
    stored = read_bucket(db, user_id, TRACKER_KEY)
    if isinstance(stored, dict) and stored.get("date") == today.isoformat():
        return get_today_tracker(db, user_id, today)

    if isinstance(stored, dict) and isinstance(stored.get("date"), str) and stored.get("date") < today.isoformat():
        if stored.get("entries"):
            _archive_day(db, user_id, stored)

    tracker = _empty_tracker(today, _num(stored.get("targetCalories")) if isinstance(stored, dict) else 0.0)
    write_bucket(db, user_id, TRACKER_KEY, tracker)
    return tracker


def build_entry(
    *,
    name: str,
    calories: float,
    protein: float = 0.0,
    carbohydrates: float = 0.0,
    fat: float = 0.0,
    lines: list[dict[str, Any]] | None = None,
    now: datetime.datetime | None = None,
) -> dict[str, Any]:
    """Build one journal entry in the exact shape the app's sync API accepts."""
    added_at = int((now or israel_now()).timestamp() * 1000)
    entry: dict[str, Any] = {
        "id": f"wa-{uuid.uuid4().hex}",
        "name": name.strip() or "פריט",
        "calories": round(_num(calories), 1),
        "protein": round(_num(protein), 1),
        "carbohydrates": round(_num(carbohydrates), 1),
        "fat": round(_num(fat), 1),
        "addedAt": added_at,
    }
    if lines:
        entry["lines"] = lines
    return entry


def append_entry(
    db: Session,
    user_id: str,
    entry: dict[str, Any],
    today: datetime.date | None = None,
) -> dict[str, Any]:
    """Append one entry to today's tracker and return the updated tracker."""
    today = today or today_local()
    tracker = ensure_today_tracker(db, user_id, today)
    tracker["entries"].append(entry)
    write_bucket(db, user_id, TRACKER_KEY, tracker)
    return tracker


def sum_entries(tracker: dict[str, Any]) -> dict[str, float]:
    totals = {"calories": 0.0, "protein": 0.0, "carbohydrates": 0.0, "fat": 0.0}
    entries = tracker.get("entries")
    if not isinstance(entries, list):
        return totals
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        for field in totals:
            totals[field] += _num(entry.get(field))
    return {field: round(value, 1) for field, value in totals.items()}


def day_summary(tracker: dict[str, Any]) -> dict[str, Any]:
    totals = sum_entries(tracker)
    target = int(_num(tracker.get("targetCalories"))) or DEFAULT_TARGET_CALORIES
    return {
        "date": tracker.get("date"),
        "targetCalories": target,
        "consumed": totals,
        "remainingCalories": round(target - totals["calories"], 1),
        "entries": len(tracker.get("entries") or []),
    }


# ---------------------------------------------------------------------------
# Water
# ---------------------------------------------------------------------------


def add_water(
    db: Session,
    user_id: str,
    amount_ml: float,
    today: datetime.date | None = None,
) -> dict[str, Any]:
    """Add water to today's bucket (resetting a stale one) and return the state."""
    today = today or today_local()
    stored = read_bucket(db, user_id, WATER_KEY)
    goal_ml = DEFAULT_WATER_GOAL_ML
    entries: list[dict[str, Any]] = []
    if isinstance(stored, dict):
        goal = _num(stored.get("goalMl"))
        if goal > 0:
            goal_ml = int(goal)
        if stored.get("date") == today.isoformat() and isinstance(stored.get("entries"), list):
            entries = [item for item in stored["entries"] if isinstance(item, dict)]

    amount = int(round(_num(amount_ml)))
    if amount <= 0:
        raise ValueError("amount must be positive")
    entries.append({"addedAt": int(israel_now().timestamp() * 1000), "amountMl": amount})

    state = {"date": today.isoformat(), "entries": entries, "goalMl": goal_ml}
    write_bucket(db, user_id, WATER_KEY, state)

    total_ml = sum(int(_num(item.get("amountMl"))) for item in entries)
    return {"date": state["date"], "totalMl": total_ml, "goalMl": goal_ml}


# ---------------------------------------------------------------------------
# The rest of the app's buckets, read-only plus workout writes
# ---------------------------------------------------------------------------

BODY_KEY = "body"
SETTINGS_KEY = "settings"
PRODUCTS_KEY = "products"
MEALS_KEY = "meals"
WORKOUT_LOG_KEY = "workout_log"
VITAMINS_CONFIG_KEY = "vitamins_config"
VITAMINS_LOG_KEY = "vitamins_log"

# The weekly resistance-workout target from his plan (frontend template default).
DEFAULT_WEEKLY_WORKOUTS = 3
# Keeps the workout blob under MAX_BLOB_BYTES for years of sessions.
MAX_WORKOUT_SESSIONS = 200


def read_macro_targets(db: Session, user_id: str) -> dict[str, float] | None:
    """The user's own protein/carbs/fat targets, when he set them."""
    settings_blob = read_bucket(db, user_id, SETTINGS_KEY)
    if not isinstance(settings_blob, dict):
        return None
    targets = settings_blob.get("macroTargets")
    if not isinstance(targets, dict):
        return None
    clean: dict[str, float] = {}
    for key in ("protein", "carbs", "fat"):
        value = targets.get(key)
        if isinstance(value, (int, float)) and not isinstance(value, bool) and value > 0:
            clean[key] = float(value)
    return clean or None


def water_today(db: Session, user_id: str, today: datetime.date | None = None) -> dict[str, Any] | None:
    today = today or today_local()
    stored = read_bucket(db, user_id, WATER_KEY)
    if not isinstance(stored, dict):
        return None
    entries = [item for item in stored.get("entries") or [] if isinstance(item, dict)]
    goal = int(_num(stored.get("goalMl"))) or DEFAULT_WATER_GOAL_ML
    total = 0
    if stored.get("date") == today.isoformat():
        total = sum(int(_num(item.get("amountMl"))) for item in entries)
    return {"date": today.isoformat(), "totalMl": total, "goalMl": goal}


def vitamins_today(db: Session, user_id: str, today: datetime.date | None = None) -> dict[str, Any] | None:
    today = today or today_local()
    config = read_bucket(db, user_id, VITAMINS_CONFIG_KEY)
    if not isinstance(config, list) or not config:
        return None
    names = {
        str(item.get("id")): str(item.get("name") or "")
        for item in config
        if isinstance(item, dict) and item.get("id")
    }
    taken_ids: list[str] = []
    log = read_bucket(db, user_id, VITAMINS_LOG_KEY)
    if isinstance(log, list):
        for day in log:
            if isinstance(day, dict) and day.get("date") == today.isoformat():
                taken_ids = [str(item) for item in day.get("taken") or []]
                break
    taken = [names[item] for item in taken_ids if item in names]
    pending = [name for key, name in names.items() if key not in taken_ids]
    return {"taken": taken, "pending": pending, "configured": len(names)}


def read_workout_log(db: Session, user_id: str) -> dict[str, Any]:
    stored = read_bucket(db, user_id, WORKOUT_LOG_KEY)
    if not isinstance(stored, dict):
        return {"version": 1, "sessions": []}
    sessions = [item for item in stored.get("sessions") or [] if isinstance(item, dict)]
    return {"version": 1, "sessions": sessions}


def build_workout_session(
    *,
    name: str,
    session_date: str,
    status: str,
    exercises: list[dict[str, Any]],
    now: datetime.datetime | None = None,
) -> dict[str, Any]:
    """One session in the shape the app's workout page reads."""
    stamp = int((now or israel_now()).timestamp() * 1000)
    return {
        "id": f"wa-{uuid.uuid4().hex}",
        "date": session_date,
        "templateId": "bot",
        "name": name.strip() or "אימון",
        "startedAt": stamp,
        "updatedAt": stamp,
        "finishedAt": stamp,
        "status": status if status in {"full", "partial", "not_done"} else "full",
        "statusManual": True,
        "exercises": exercises,
    }


def append_workout_session(
    db: Session, user_id: str, session: dict[str, Any]
) -> dict[str, Any]:
    """Append one session to ``workout_log`` and return the updated state."""
    state = read_workout_log(db, user_id)
    sessions = [item for item in state["sessions"] if isinstance(item, dict)]
    # Re-dictating the same day's workout corrects it instead of duplicating it.
    sessions = [
        item
        for item in sessions
        if not (
            item.get("date") == session.get("date")
            and str(item.get("name") or "") == str(session.get("name") or "")
            and str(item.get("id") or "").startswith("wa-")
        )
    ]
    sessions.append(session)
    sessions = sorted(sessions, key=lambda item: str(item.get("date") or ""))[-MAX_WORKOUT_SESSIONS:]
    state = {"version": 1, "sessions": sessions}
    write_bucket(db, user_id, WORKOUT_LOG_KEY, state)
    return state


# ---------------------------------------------------------------------------
# Correcting an entry that is already in today's journal
# ---------------------------------------------------------------------------


def find_today_entries(
    db: Session, user_id: str, query: str, today: datetime.date | None = None
) -> list[dict[str, Any]]:
    """Today's entries whose name contains ``query`` (all of them when empty)."""
    tracker = get_today_tracker(db, user_id, today)
    entries = [entry for entry in tracker.get("entries") or [] if isinstance(entry, dict)]
    needle = (query or "").strip().lower()
    if not needle:
        return entries
    return [entry for entry in entries if needle in str(entry.get("name") or "").lower()]


def update_entry(
    db: Session,
    user_id: str,
    entry_id: str,
    changes: dict[str, Any],
    today: datetime.date | None = None,
) -> dict[str, Any] | None:
    """Apply ``changes`` to one of today's entries; returns the entry or None."""
    today = today or today_local()
    tracker = ensure_today_tracker(db, user_id, today)
    entries = [entry for entry in tracker.get("entries") or [] if isinstance(entry, dict)]
    updated: dict[str, Any] | None = None
    for entry in entries:
        if entry.get("id") != entry_id:
            continue
        for key in ("name", "calories", "protein", "carbohydrates", "fat"):
            if key in changes and changes[key] is not None:
                value = changes[key]
                entry[key] = round(_num(value), 1) if key != "name" else str(value).strip()
        updated = entry
        break
    if updated is None:
        return None
    tracker["entries"] = entries
    write_bucket(db, user_id, TRACKER_KEY, tracker)
    return updated


def delete_entry(
    db: Session,
    user_id: str,
    entry_id: str,
    today: datetime.date | None = None,
) -> bool:
    """Remove one of today's entries; True when something was removed."""
    today = today or today_local()
    tracker = ensure_today_tracker(db, user_id, today)
    entries = [entry for entry in tracker.get("entries") or [] if isinstance(entry, dict)]
    remaining = [entry for entry in entries if entry.get("id") != entry_id]
    if len(remaining) == len(entries):
        return False
    tracker["entries"] = remaining
    write_bucket(db, user_id, TRACKER_KEY, tracker)
    return True
