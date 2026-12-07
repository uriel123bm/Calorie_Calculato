"""Sunday push: a short weekly recap with one concrete tip.

Pure functions over the synced history so they are easy to test. The week is
the 7 days before ``today`` (Sunday to Saturday when run on Sunday).
"""
from __future__ import annotations

import datetime
from typing import Any

DEFAULT_PROTEIN_TARGET = 120.0
# Calories within this band of the day's target count as "on target".
ON_TARGET_LOW = 0.9
ON_TARGET_HIGH = 1.1
PROTEIN_OK_RATIO = 0.9

# datetime.weekday(): Monday=0 ... Sunday=6
HEBREW_DAYS = ["שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת", "ראשון"]
WEEKEND = {4, 5}  # Friday, Saturday (Israel)


def _num(value: Any) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return 0.0
    return float(value) if value > 0 and value == value and value != float("inf") else 0.0


def _day_totals(day: dict[str, Any]) -> tuple[float, float]:
    cal = prot = 0.0
    for entry in day.get("entries") or []:
        if isinstance(entry, dict):
            cal += _num(entry.get("calories"))
            prot += _num(entry.get("protein"))
    return cal, prot


def collect_week(
    history: Any,
    tracker: Any,
    today: datetime.date,
) -> dict[datetime.date, dict[str, Any]]:
    """Map each date of the last 7 days to a day blob (history first, tracker as fallback)."""
    start = today - datetime.timedelta(days=7)
    days: dict[datetime.date, dict[str, Any]] = {}
    candidates = list(history) if isinstance(history, list) else []
    if isinstance(tracker, dict):
        candidates.append(tracker)
    for item in candidates:
        if not isinstance(item, dict) or not isinstance(item.get("date"), str):
            continue
        try:
            d = datetime.date.fromisoformat(item["date"])
        except ValueError:
            continue
        if not (start <= d < today):
            continue
        prev = days.get(d)
        if prev is None or _day_totals(item)[0] > _day_totals(prev)[0]:
            days[d] = item
    return days


def build_weekly_summary(
    history: Any,
    tracker: Any,
    today: datetime.date,
    fallback_target: float = 0.0,
    protein_target: float = DEFAULT_PROTEIN_TARGET,
) -> tuple[str, str]:
    """Return (title, body) for the weekly push."""
    title = "📊 סיכום שבועי"
    week = collect_week(history, tracker, today)

    rows: list[tuple[datetime.date, float, float, float]] = []  # date, kcal, protein, target
    for d, blob in sorted(week.items()):
        cal, prot = _day_totals(blob)
        if cal <= 0:
            continue
        target = _num(blob.get("targetCalories")) or fallback_target
        rows.append((d, cal, prot, target))

    if len(rows) < 2:
        n = len(rows)
        return title, (
            "השבוע רשמת רק "
            + ("יום אחד" if n == 1 else "אפס ימים")
            + ". רישום של כמה ימים ברצף מאפשר לראות מגמה אמיתית. נסה השבוע לרשום כל יום."
        )

    avg_cal = sum(r[1] for r in rows) / len(rows)
    with_target = [r for r in rows if r[3] > 0]
    avg_target = sum(r[3] for r in with_target) / len(with_target) if with_target else 0.0
    protein_days = sum(1 for r in rows if protein_target > 0 and r[2] >= protein_target * PROTEIN_OK_RATIO)

    head = f"ממוצע {round(avg_cal):,} קל׳"
    if avg_target > 0:
        head += f" מתוך {round(avg_target):,}"
    parts = [head, f"חלבון ביעד ב-{protein_days} מתוך {len(rows)} ימים"]

    if with_target:
        scored = sorted(with_target, key=lambda r: abs(r[1] - r[3]) / r[3])
        best, worst = scored[0], scored[-1]
        parts.append(f"הכי קרוב ליעד: יום {HEBREW_DAYS[best[0].weekday()]}")
        if worst is not best:
            parts.append(f"הכי רחוק: יום {HEBREW_DAYS[worst[0].weekday()]}")

    tip = _tip(rows, avg_cal, avg_target, protein_days, protein_target)
    return title, ". ".join(parts) + ". " + tip


def _tip(
    rows: list[tuple[datetime.date, float, float, float]],
    avg_cal: float,
    avg_target: float,
    protein_days: int,
    protein_target: float,
) -> str:
    if len(rows) < 4:
        return f"טיפ: נרשמו {len(rows)} ימים בלבד. ככל שרושמים יותר ימים, הסיכום מדויק יותר."

    if protein_target > 0:
        weekend = [r[2] for r in rows if r[0].weekday() in WEEKEND]
        weekday = [r[2] for r in rows if r[0].weekday() not in WEEKEND]
        if (
            weekend
            and len(weekday) >= 2
            and max(weekend) < protein_target * PROTEIN_OK_RATIO
            and (sum(weekend) / len(weekend)) < 0.8 * (sum(weekday) / len(weekday))
        ):
            return "טיפ: אתה מפספס חלבון בסופי שבוע. תכנן מראש ארוחה עם מקור חלבון."
        if protein_days <= len(rows) // 2:
            return "טיפ: החלבון נמוך ברוב הימים. הוסף מקור חלבון לארוחת בוקר, למשל ביצים או גבינה."

    if avg_target > 0:
        if avg_cal > avg_target * 1.1:
            return "טיפ: הממוצע מעל היעד. הקטנת מנה אחת ביום מספיקה כדי לחזור לטווח."
        if avg_cal < avg_target * 0.85:
            return "טיפ: הממוצע נמוך משמעותית מהיעד. ודא שלא מפספסים ארוחות ברישום."

    return "טיפ: שבוע מאוזן. המשך באותו קצב."
