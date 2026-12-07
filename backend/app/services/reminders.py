"""User-chosen reminder times (Israel local hour) for the push reminders.

Stored in the synced ``settings`` bucket as ``reminderTimes``: a dict of
reminder kind -> hour (0-23). A kind that is missing keeps its fixed daily
cron, so existing users see no change until they pick a time.
"""
from __future__ import annotations

import datetime
from typing import Any

try:  # tzdata may be missing on slim images
    from zoneinfo import ZoneInfo

    _IL = ZoneInfo("Asia/Jerusalem")
except Exception:  # pragma: no cover - fallback only
    _IL = datetime.timezone(datetime.timedelta(hours=2))

REMINDER_KINDS: tuple[str, ...] = ("vitamins", "meals", "water", "evening", "weekly")

# Hours used by the fixed daily crons today (Israel time); shown as defaults in the UI.
DEFAULT_HOURS: dict[str, int] = {
    "vitamins": 8,
    "meals": 12,
    "water": 20,
    "evening": 20,
    "weekly": 8,
}

WEEKLY_WEEKDAY = 6  # Sunday in datetime.weekday() terms is 6


def sanitize_reminder_times(value: Any) -> dict[str, int]:
    """Keep only known kinds with an integer hour in 0..23."""
    if not isinstance(value, dict):
        return {}
    clean: dict[str, int] = {}
    for kind in REMINDER_KINDS:
        hour = value.get(kind)
        if isinstance(hour, bool) or not isinstance(hour, int):
            continue
        if 0 <= hour <= 23:
            clean[kind] = hour
    return clean


def israel_now(now: datetime.datetime | None = None) -> datetime.datetime:
    base = now if now is not None else datetime.datetime.now(datetime.timezone.utc)
    if base.tzinfo is None:
        base = base.replace(tzinfo=datetime.timezone.utc)
    return base.astimezone(_IL)


def due_kinds(times: dict[str, int], now_il: datetime.datetime) -> list[str]:
    """Kinds the user customised whose chosen hour is the current Israel hour.

    The weekly summary only fires on Sunday (its day is not configurable).
    """
    due: list[str] = []
    for kind, hour in times.items():
        if hour != now_il.hour:
            continue
        if kind == "weekly" and now_il.weekday() != WEEKLY_WEEKDAY:
            continue
        due.append(kind)
    return due
