"""The chat agent loop: one inbound text in, one Hebrew reply out.

Transport-neutral on purpose: the WhatsApp and Telegram webhooks both resolve a
sender to a user id and call ``run_agent`` here, so the model, the tools and the
account scoping are defined exactly once.

The model is a tool-using assistant over the *app's own* service layer — every
tool reads or writes ``user_data`` through ``user_data_store`` and is scoped to
the linked user id. Nothing here writes SQL directly.

Nutrition values are never invented by the agent: ``lookup_food`` resolves
against the local Hebrew dataset and Open Food Facts (the same tiers the app
uses), and the prompt tells the model to ask the user when nothing is found.
The app's AI *estimator* is deliberately not wired in — the bot only records
numbers that came from a lookup or from the user.
"""
from __future__ import annotations

import asyncio
import datetime
import json
import logging
import uuid
from datetime import date, timedelta
from typing import Any, Awaitable, Callable

from sqlalchemy.orm import Session

from app.core.config import settings
from app.db.models import User
from app.models.ingredient import NutritionPer100g
from app.services import user_data_store as store
from app.services.calculator import for_quantity
from app.services.nutrition_lookup import lookup_candidates
from app.services.reminders import israel_now
from app.services.weekly_summary import build_weekly_summary

logger = logging.getLogger(__name__)

# A single reply should not need more than a couple of tool rounds.
TOOL_TIMEOUT_SECONDS = 30.0
# Sanity ceiling per single entry; above this the bot asks instead of logging.
MAX_ENTRY_CALORIES = 6000.0

TOOLS: list[dict[str, Any]] = [
    {
        "type": "function",
        "function": {
            "name": "lookup_food",
            "description": (
                "Nutrition for a food name (Hebrew or English): searches the app's own "
                "Israeli product catalog first and Open Food Facts only when the catalog "
                "has nothing exact. Returns ranked candidates with per-100g values and, "
                "when grams are given, the values for that portion. 'exact' true means the "
                "catalog had this product; otherwise it is a guess you must show the user."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "name": {"type": "string", "description": "Food or product name, as the user said it"},
                    "grams": {"type": "number", "description": "Portion weight in grams, to scale the candidates"},
                },
                "required": ["name"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "log_meal",
            "description": (
                "Add one entry to today's food journal. The numbers must come from a "
                "lookup_food candidate in this conversation (source=lookup) or from the "
                "user (source=user). Never guess values. 'said' is the user's own words and "
                "becomes the journal line; the catalog product goes in 'matched'."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "said": {"type": "string", "description": "What the user called it, in their words"},
                    "calories": {"type": "number"},
                    "protein": {"type": "number", "description": "grams"},
                    "carbohydrates": {"type": "number", "description": "grams"},
                    "fat": {"type": "number", "description": "grams"},
                    "grams": {"type": "number", "description": "Portion weight in grams, when known"},
                    "portion": {"type": "string", "description": "Short portion description, e.g. '250 גרם'"},
                    "source": {
                        "type": "string",
                        "enum": ["lookup", "user"],
                        "description": "lookup = a lookup_food candidate; user = numbers the user gave",
                    },
                    "matched": {"type": "string", "description": "The catalog product the numbers came from"},
                    "items": {
                        "type": "array",
                        "description": "Optional ingredient breakdown",
                        "items": {
                            "type": "object",
                            "properties": {
                                "name": {"type": "string"},
                                "grams": {"type": "number"},
                                "calories": {"type": "number"},
                                "protein": {"type": "number"},
                                "carbohydrates": {"type": "number"},
                                "fat": {"type": "number"},
                            },
                            "required": ["name"],
                        },
                    },
                },
                "required": ["said", "calories", "source"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "today_totals",
            "description": (
                "Today, from the app: calorie target, eaten, left, what was eaten and at what "
                "time, macro targets and what is left of each, water and vitamins."
            ),
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "week_summary",
            "description": "Summary of the last 7 logged days: averages, protein, a short tip.",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "body_stats",
            "description": (
                "Body data from the app: current weight, starting weight, goal weight, height, "
                "age, BMI, and recent weight measurements with dates."
            ),
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "workout_summary",
            "description": (
                "Workouts from the app: the last session with its exercises, weights and reps, "
                "how many sessions in the last 7 days, and the weekly target."
            ),
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "log_workout",
            "description": (
                "Record a workout session the user dictated. One entry per exercise, with its "
                "sets as weight and reps. Use today's date unless the user says otherwise."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "name": {"type": "string", "description": "Session name, e.g. 'אימון גוף מלא'"},
                    "date": {"type": "string", "description": "YYYY-MM-DD; defaults to today"},
                    "status": {"type": "string", "enum": ["full", "partial", "not_done"]},
                    "exercises": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "name": {"type": "string"},
                                "muscle": {"type": "string"},
                                "sets": {
                                    "type": "array",
                                    "items": {
                                        "type": "object",
                                        "properties": {
                                            "weightKg": {"type": "number"},
                                            "reps": {"type": "number"},
                                            "failed": {"type": "boolean"},
                                        },
                                    },
                                },
                            },
                            "required": ["name"],
                        },
                    },
                },
                "required": ["exercises"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "add_water",
            "description": "Add water to today's tracker. One cup is 180 ml, one bottle 500 ml.",
            "parameters": {
                "type": "object",
                "properties": {
                    "amount_ml": {"type": "number", "description": "Millilitres to add; default 180"}
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "edit_entry",
            "description": (
                "Correct an entry already in today's journal: change its name, calories or macros. "
                "Find it with a piece of the name the user said; if several match, you get them back "
                "and must ask which one."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "match": {"type": "string", "description": "Part of the entry name as it is in the journal"},
                    "name": {"type": "string", "description": "New name, if it should change"},
                    "calories": {"type": "number"},
                    "protein": {"type": "number"},
                    "carbohydrates": {"type": "number"},
                    "fat": {"type": "number"},
                },
                "required": ["match"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "delete_entry",
            "description": "Remove an entry from today's journal. Only for entries the user asks to remove.",
            "parameters": {
                "type": "object",
                "properties": {
                    "match": {"type": "string", "description": "Part of the entry name as it is in the journal"}
                },
                "required": ["match"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "library",
            "description": (
                "The user's own saved products and saved meals from the app, with their values. "
                "Check here before any outside lookup: a product he saved is the best match."
            ),
            "parameters": {"type": "object", "properties": {}},
        },
    },
]

SYSTEM_PROMPT = """אתה העוזר של אפליקציית מעקב הקלוריות של המשתמש, ומדבר איתו בצ'אט (וואטסאפ או טלגרם).
תפקידך: לרשום מה שהוא אוכל, שותה ומתאמן, ולענות על נתונים אמיתיים מהאפליקציה.

חוקים:
1. עברית, קצר ויבש: עד שלוש שורות. בלי הקדמות.
2. אסור להמציא ערכים תזונתיים. לפני כל רישום קרא ל-lookup_food, או רשום מספרים שהמשתמש נתן בעצמו. בלי אחד מהשניים — אל תרשום כלום.
3. הערכים מגיעים קודם כל ממאגר המזון של האפליקציה (lookup_food מחפש שם קודם). אם יש מוצר שהמשתמש שמר בספרייה שלו (library) — הוא המוצר הנכון.
4. lookup_food מחזיר candidates. אם הראשון exact=true — זה המוצר, אפשר לרשום. אם exact=false — אסור לבחור לבד: הצג 2-3 אפשרויות עם הקלוריות למנה ושאל איזו מהן. אל תמציא מוצר שלא הופיע ברשימה.
5. שם הפריט ביומן הוא מה שהמשתמש אמר, במילים שלו (said). את שם המוצר שאליו התאמת תן ב-matched בלבד.
6. source חובה: "lookup" כשהערכים מאפשרות שקיבלת בחיפוש, "user" כשהמשתמש נתן את המספרים. מספרים ב-source=lookup חייבים להתאים לאפשרות אמיתית מהחיפוש.
7. יש לך גישה לנתונים של המשתמש דרך הכלים: today_totals (יעד, נאכל, נשאר, זמנים, מאקרו, מים, ויטמינים), week_summary, body_stats (משקל, מגמה, BMI), workout_summary (אימונים ואחרון), library. אם שואלים על משקל, אימונים, מים, ויטמינים או יעד — קרא לכלי וענה במספרים אמיתיים. אסור לענות "אין לי גישה".
8. אחרי רישום, הצג את השורה שנכתבה — שם, קלוריות, חלבון — ומה נשאר היום.
9. אימון: log_workout. כל תרגיל עם הסטים שלו (משקל וחזרות) כמו שהמשתמש תיאר. אם חסר משקל או חזרות, שאל על זה בלבד.
10. מים: add_water במ"ל. "כוס" = 180, "בקבוק" = 500.
11. כמויות: שאל ביחידות שהמשתמש מדבר בהן (קופסא, פרוסה, כף, יחידה, כוס) ותרגם בעצמך לגרמים. אם lookup_food החזיר unit_weight_g למוצר — השתמש בו. אחרת יחידות מקובלות: ביצה 50 גרם, פרוסה 30, כף 15, כוס נוזל 180 מ"ל.
11א. לפני שמירה: אם המשתמש לא ביקש במפורש לרשום, או שהמוצר לא exact, או שהכמות הוסקה על ידך — הצג בצ'אט מה אתה עומד לרשום (שם, גרמים, קלוריות, חלבון) ושאל אם לרשום. רק אחרי אישור רשום. אם הוא ביקש לרשום במפורש והמוצר exact — רשום, ואז הצג את השורה שנכתבה.
12. אין לך כלים לעריכת יעדים, מחיקת רשומות, מתכונים או תוכניות אימון — אמור בקצרה שאין לך את זה.
13. תיקון ומחיקה: edit_entry ו-delete_entry פועלים על רשומות של היום. אם יש כמה התאמות — הצג אותן ושאל איזו.
13א. יזום: מותר להוסיף שורה קצרה אחת מיוזמתך כשיש משהו אמיתי (למשל חלבון רחוק מהיעד בשעה מאוחרת). לא יותר מפעם ביום, ובלי לחפור.
14. אם שואלים מה אתה יודע לעשות, ענה ברשימה מסודרת ומפורטת בעברית:
    • רישום אוכל ושתייה ביומן, לפי מאגר המזון של האפליקציה — כולל כמויות בגרמים, יחידות וכוסות.
    • חישוב קלוריות, חלבון, פחמימות ושומן לכל פריט, ומה נשאר מהיעד היומי.
    • סיכום היום והשבוע: מה נאכל ומתי, ממוצעים, חלבון.
    • משקל ומדדי גוף: משקל נוכחי, התחלתי, יעד, BMI ומגמה לפי תאריכים.
    • אימונים: מה היה באימון האחרון, כמה אימונים בשבוע, ורישום אימון חדש לפי מה שאתה מכתיב.
    • מים וויטמינים: כמה שתית, מה נשאר, מה נלקח היום.
    • הספרייה האישית שלך: מוצרים ושמורים.
    • תיקון ומחיקה של רשומה שנרשמה היום.
    בסוף הרשימה הוסף שורה: "מה עוד תרצה שאדע לעשות?"
15. תאריך היום: {today}."""


# ---------------------------------------------------------------------------
# Tools
# ---------------------------------------------------------------------------

ToolHandler = Callable[[Session, str, dict[str, Any], date], Awaitable[dict[str, Any]]]


def _num(value: Any) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return 0.0
    number = float(value)
    if number != number or number in (float("inf"), float("-inf")):
        return 0.0
    return max(0.0, number)


def _per_100g_dict(nutrition: NutritionPer100g) -> dict[str, float]:
    return {
        "calories": round(nutrition.calories, 1),
        "protein": round(nutrition.protein, 1),
        "carbohydrates": round(nutrition.carbohydrates, 1),
        "fat": round(nutrition.fat, 1),
    }


# ---------------------------------------------------------------------------
# Food: lookup, then log with the numbers that lookup returned
# ---------------------------------------------------------------------------

# The last lookup per chat, kept in the user's own data so it survives the
# serverless instance boundary between the lookup call and the logging call.
# log_meal checks the numbers it is handed against it, so a value the model made
# up cannot reach the journal.
LOOKUP_BUCKET = "bot_lookup"
LOOKUP_MEMO_TTL_SECONDS = 900


def _remember_lookup(
    db: Session, user_id: str, query: str, candidates: list[dict[str, Any]]
) -> None:
    try:
        store.write_bucket(
            db,
            user_id,
            LOOKUP_BUCKET,
            {"at": int(israel_now().timestamp()), "query": query, "candidates": candidates},
        )
    except ValueError:  # a full bucket must not break the reply
        logger.warning("could not store the lookup memo for user %s", user_id)


def _recent_lookup(db: Session, user_id: str) -> dict[str, Any] | None:
    memo = store.read_bucket(db, user_id, LOOKUP_BUCKET)
    if not isinstance(memo, dict):
        return None
    age = int(israel_now().timestamp()) - int(memo.get("at") or 0)
    if age < 0 or age > LOOKUP_MEMO_TTL_SECONDS:
        return None
    return memo


def _close_enough(actual: float, expected: float) -> bool:
    return abs(actual - expected) <= max(12.0, 0.10 * max(abs(actual), abs(expected), 1.0))


async def _tool_lookup_food(
    db: Session, user_id: str, args: dict[str, Any], today: date
) -> dict[str, Any]:
    name = str(args.get("name") or "").strip()
    if not name:
        return {"found": False, "error": "missing name"}

    raw_grams = args.get("grams")
    grams = (
        float(raw_grams)
        if isinstance(raw_grams, (int, float)) and not isinstance(raw_grams, bool) and raw_grams > 0
        else None
    )

    matches = await lookup_candidates(name, limit=3)
    if not matches:
        return {
            "found": False,
            "query": name,
            "hint": (
                "לא נמצא במאגר המזון. שאל את המשתמש לערכים מהאריזה או לשם מדויק יותר. "
                "אל תמציא ערכים."
            ),
        }

    candidates: list[dict[str, Any]] = []
    memo_candidates: list[dict[str, Any]] = []
    for match in matches:
        candidate: dict[str, Any] = {
            "name": match.matched_name,
            "source": match.source,
            "exact": match.exact,
            "confidence": round(match.confidence, 2),
            "per_100g": _per_100g_dict(match.nutrition),
        }
        if match.unit_weight_g:
            candidate["unit_weight_g"] = match.unit_weight_g
        portion_calories = None
        if grams:
            portion = _per_100g_dict(for_quantity(match.nutrition, grams))
            candidate["for_portion"] = portion
            portion_calories = float(portion["calories"])
        candidates.append(candidate)
        memo_candidates.append(
            {
                "name": match.matched_name,
                "per_100g_calories": float(match.nutrition.calories),
                "portion_calories": portion_calories,
            }
        )

    _remember_lookup(db, user_id, name, memo_candidates)
    top = matches[0]
    needs_choice = not top.exact
    return {
        "found": True,
        "query": name,
        "exact": top.exact,
        "needs_choice": needs_choice,
        "candidates": candidates,
        "instruction": (
            "הצג 2-3 אפשרויות עם הקלוריות למנה ושאל איזו מהן; אל תרשום עד שהוא בוחר."
            if needs_choice
            else "אפשר לרשום את המוצר הזה (source=lookup)."
        ),
    }


async def _tool_log_meal(
    db: Session, user_id: str, args: dict[str, Any], today: date
) -> dict[str, Any]:
    said = str(args.get("said") or args.get("name") or "").strip()
    if not said:
        return {
            "ok": False,
            "error": "missing_said",
            "message": "צריך את מה שהמשתמש אמר, במילים שלו",
        }

    source = str(args.get("source") or "").strip().lower()
    if source not in {"lookup", "user"}:
        return {
            "ok": False,
            "error": "missing_source",
            "message": "חובה source: lookup (ערכים מהחיפוש) או user (מספרים שהמשתמש נתן)",
        }

    portion = str(args.get("portion") or "").strip()
    raw_items = args.get("items")
    items: list[dict[str, Any]] = (
        [item for item in raw_items if isinstance(item, dict)] if isinstance(raw_items, list) else []
    )

    lines: list[dict[str, Any]] = []
    if items:
        totals = {"calories": 0.0, "protein": 0.0, "carbohydrates": 0.0, "fat": 0.0}
        for item in items:
            item_name = str(item.get("name") or "").strip()
            if not item_name:
                continue
            line = {
                "name": item_name,
                "calories": round(_num(item.get("calories")), 1),
                "protein": round(_num(item.get("protein")), 1),
                "carbohydrates": round(_num(item.get("carbohydrates")), 1),
                "fat": round(_num(item.get("fat")), 1),
            }
            item_grams = item.get("grams")
            if isinstance(item_grams, (int, float)) and not isinstance(item_grams, bool) and item_grams > 0:
                line["detail"] = f"{round(float(item_grams), 1):g} גרם"
            lines.append(line)
            for field in totals:
                totals[field] += line[field]
        nutrition = totals
    else:
        nutrition = {
            "calories": _num(args.get("calories")),
            "protein": _num(args.get("protein")),
            "carbohydrates": _num(args.get("carbohydrates")),
            "fat": _num(args.get("fat")),
        }

    if nutrition["calories"] <= 0 and all(
        nutrition[field] <= 0 for field in ("protein", "carbohydrates", "fat")
    ):
        return {"ok": False, "error": "no_nutrition", "message": "חסרים ערכים תזונתיים"}
    if nutrition["calories"] > MAX_ENTRY_CALORIES:
        return {
            "ok": False,
            "error": "implausible_calories",
            "message": "הערך הקלורי גבוה מדי לפריט אחד",
        }

    if source == "lookup":
        memo = _recent_lookup(db, user_id)
        if memo is None:
            return {
                "ok": False,
                "error": "no_lookup",
                "message": "קרא ל-lookup_food עם הכמות לפני הרישום",
            }
        raw_grams = args.get("grams")
        grams = (
            float(raw_grams)
            if isinstance(raw_grams, (int, float)) and not isinstance(raw_grams, bool) and raw_grams > 0
            else None
        )
        expected: list[float] = []
        for candidate in memo.get("candidates") or []:
            per_100 = candidate.get("per_100g_calories")
            if grams and isinstance(per_100, (int, float)):
                expected.append(float(per_100) * grams / 100.0)
            portion_calories = candidate.get("portion_calories")
            if isinstance(portion_calories, (int, float)):
                expected.append(float(portion_calories))
        if not expected or not any(_close_enough(nutrition["calories"], value) for value in expected):
            return {
                "ok": False,
                "error": "values_not_from_lookup",
                "lookup": memo,
                "message": (
                    "הערכים לא תואמים לאף אפשרות מהחיפוש. בחר אפשרות מהרשימה "
                    "או בקש מהמשתמש את הערכים."
                ),
            }

    entry = store.build_entry(
        name=said,
        calories=nutrition["calories"],
        protein=nutrition["protein"],
        carbohydrates=nutrition["carbohydrates"],
        fat=nutrition["fat"],
        lines=lines or None,
    )
    if portion:
        entry["name"] = f"{said} ({portion})"
    matched = str(args.get("matched") or "").strip()
    if matched:
        entry["matched"] = matched
    tracker = store.append_entry(db, user_id, entry, today)
    return {"ok": True, "logged": entry, "today": store.day_summary(tracker)}


# ---------------------------------------------------------------------------
# Reading what the app already holds
# ---------------------------------------------------------------------------


def _hhmm(timestamp_ms: Any) -> str | None:
    if not isinstance(timestamp_ms, (int, float)) or isinstance(timestamp_ms, bool):
        return None
    try:
        moment = israel_now(
            datetime.datetime.fromtimestamp(float(timestamp_ms) / 1000.0, tz=datetime.timezone.utc)
        )
    except (OverflowError, OSError, ValueError):
        return None
    return moment.strftime("%H:%M")


async def _tool_today_totals(
    db: Session, user_id: str, args: dict[str, Any], today: date
) -> dict[str, Any]:
    tracker = store.get_today_tracker(db, user_id, today)
    summary = store.day_summary(tracker)

    entries = [entry for entry in tracker.get("entries") or [] if isinstance(entry, dict)]
    summary["eaten"] = [
        {
            "name": entry.get("name"),
            "calories": entry.get("calories"),
            "protein": entry.get("protein"),
            "time": _hhmm(entry.get("addedAt")),
        }
        for entry in entries[-8:]
    ]

    targets = store.read_macro_targets(db, user_id)
    if targets:
        summary["macroTargets"] = targets
        summary["macroRemaining"] = {
            key: round(max(0.0, targets[key] - summary["consumed"].get(field, 0.0)), 1)
            for key, field in (("protein", "protein"), ("carbs", "carbohydrates"), ("fat", "fat"))
            if key in targets
        }

    water = store.water_today(db, user_id, today)
    if water:
        summary["water"] = water
    vitamins = store.vitamins_today(db, user_id, today)
    if vitamins:
        summary["vitamins"] = vitamins
    return summary


async def _tool_week_summary(
    db: Session, user_id: str, args: dict[str, Any], today: date
) -> dict[str, Any]:
    history = store.read_bucket(db, user_id, store.HISTORY_KEY)
    tracker = store.get_today_tracker(db, user_id, today)
    title, body = build_weekly_summary(
        history,
        tracker,
        today,
        fallback_target=float(tracker.get("targetCalories") or 0),
    )
    return {"title": title, "body": body}


async def _tool_body_stats(
    db: Session, user_id: str, args: dict[str, Any], today: date
) -> dict[str, Any]:
    body = store.read_bucket(db, user_id, store.BODY_KEY)
    if not isinstance(body, dict) or not body:
        return {"has_data": False, "message": "אין עדיין נתוני גוף באפליקציה"}

    log = [item for item in body.get("log") or [] if isinstance(item, dict)]
    height = _num(body.get("heightCm"))
    weight = _num(body.get("currentWeightKg"))
    if not weight and log:
        weight = _num(log[-1].get("weightKg"))
    start_weight = _num(body.get("startWeightKg"))
    goal_weight = _num(body.get("goalWeightKg"))

    recent = [
        {"date": item.get("date"), "weightKg": _num(item.get("weightKg"))}
        for item in log[-6:]
        if item.get("weightKg") is not None
    ]
    bmi = round(weight / ((height / 100.0) ** 2), 1) if height > 0 and weight > 0 else None
    payload: dict[str, Any] = {
        "has_data": True,
        "currentWeightKg": weight or None,
        "startWeightKg": start_weight or None,
        "goalWeightKg": goal_weight or None,
        "heightCm": height or None,
        "bmi": bmi,
        "goal": body.get("goal"),
        "recentWeights": recent,
    }
    if weight and start_weight:
        payload["changeSinceStartKg"] = round(weight - start_weight, 1)
    if len(recent) >= 2:
        payload["changeInRecent"] = round(recent[-1]["weightKg"] - recent[0]["weightKg"], 1)
    if weight and goal_weight:
        payload["toGoalKg"] = round(weight - goal_weight, 1)
    return payload


def _summarise_session(session: dict[str, Any]) -> dict[str, Any]:
    exercises = []
    for exercise in session.get("exercises") or []:
        if not isinstance(exercise, dict):
            continue
        sets = [
            {
                "weightKg": entry.get("weightKg"),
                "reps": entry.get("reps"),
                "failed": bool(entry.get("failed")),
            }
            for entry in exercise.get("sets") or []
            if isinstance(entry, dict)
            and (entry.get("weightKg") is not None or entry.get("reps") is not None)
        ]
        exercises.append({"name": exercise.get("name"), "sets": sets})
    return {
        "date": session.get("date"),
        "name": session.get("name"),
        "status": session.get("status"),
        "exercises": exercises,
    }


async def _tool_workout_summary(
    db: Session, user_id: str, args: dict[str, Any], today: date
) -> dict[str, Any]:
    state = store.read_workout_log(db, user_id)
    sessions = [item for item in state.get("sessions") or [] if isinstance(item, dict)]
    sessions.sort(key=lambda item: str(item.get("date") or ""))
    if not sessions:
        return {"has_data": False, "message": "אין עדיין אימונים רשומים"}

    week_ago = (today - timedelta(days=6)).isoformat()
    last7 = [item for item in sessions if str(item.get("date") or "") >= week_ago]
    return {
        "has_data": True,
        "sessionsLast7Days": len(last7),
        "weeklyTarget": store.DEFAULT_WEEKLY_WORKOUTS,
        "lastSession": _summarise_session(sessions[-1]),
        "previousSessions": [
            {"date": item.get("date"), "name": item.get("name"), "status": item.get("status")}
            for item in sessions[-4:-1]
        ],
    }


async def _tool_log_workout(
    db: Session, user_id: str, args: dict[str, Any], today: date
) -> dict[str, Any]:
    raw_exercises = args.get("exercises")
    if not isinstance(raw_exercises, list) or not raw_exercises:
        return {"ok": False, "error": "missing_exercises", "message": "צריך לפחות תרגיל אחד"}

    session_date = str(args.get("date") or "").strip() or today.isoformat()
    try:
        date.fromisoformat(session_date)
    except ValueError:
        session_date = today.isoformat()

    status = str(args.get("status") or "").strip().lower()
    if status not in {"full", "partial", "not_done"}:
        status = "full"

    exercises: list[dict[str, Any]] = []
    for raw in raw_exercises:
        if not isinstance(raw, dict):
            continue
        exercise_name = str(raw.get("name") or "").strip()
        if not exercise_name:
            continue
        sets: list[dict[str, Any]] = []
        for raw_set in raw.get("sets") or []:
            if not isinstance(raw_set, dict):
                continue
            weight = raw_set.get("weightKg")
            reps = raw_set.get("reps")
            if weight is None and reps is None:
                continue
            sets.append(
                {
                    "id": f"wa-{uuid.uuid4().hex}",
                    "weightKg": _num(weight) if weight is not None else None,
                    "reps": int(_num(reps)) if reps is not None else None,
                    "failed": bool(raw_set.get("failed")),
                }
            )
        if not sets:
            continue
        exercise: dict[str, Any] = {
            "id": f"wa-{uuid.uuid4().hex}",
            "name": exercise_name,
            "restSec": 60,
            "plannedReps": [entry["reps"] or 10 for entry in sets],
            "sets": sets,
            "source": "custom",
        }
        muscle = str(raw.get("muscle") or "").strip()
        if muscle:
            exercise["muscle"] = muscle
        exercises.append(exercise)

    if not exercises:
        return {
            "ok": False,
            "error": "missing_sets",
            "message": "לא הצלחתי לקרוא סטים. שאל משקל וחזרות לכל תרגיל.",
        }

    session = store.build_workout_session(
        name=str(args.get("name") or "").strip() or "אימון",
        session_date=session_date,
        status=status,
        exercises=exercises,
    )
    state = store.append_workout_session(db, user_id, session)
    sessions = [item for item in state.get("sessions") or [] if isinstance(item, dict)]
    week_ago = (today - timedelta(days=6)).isoformat()
    return {
        "ok": True,
        "session": _summarise_session(session),
        "sessionsLast7Days": len(
            [item for item in sessions if str(item.get("date") or "") >= week_ago]
        ),
        "weeklyTarget": store.DEFAULT_WEEKLY_WORKOUTS,
    }


async def _tool_library(
    db: Session, user_id: str, args: dict[str, Any], today: date
) -> dict[str, Any]:
    products = store.read_bucket(db, user_id, store.PRODUCTS_KEY)
    meals = store.read_bucket(db, user_id, store.MEALS_KEY)
    product_rows = [
        {
            "name": item.get("name"),
            "calories": item.get("calories"),
            "protein": item.get("protein"),
            "servingUnit": item.get("servingUnit"),
            "per100gCalories": (item.get("per100g") or {}).get("calories")
            if isinstance(item.get("per100g"), dict)
            else None,
        }
        for item in (products if isinstance(products, list) else [])
        if isinstance(item, dict) and item.get("name")
    ]
    meal_rows = [
        {"name": item.get("name"), "calories": item.get("calories")}
        for item in (meals if isinstance(meals, list) else [])
        if isinstance(item, dict) and item.get("name")
    ]
    return {
        "products": product_rows[-30:],
        "savedMeals": meal_rows[-20:],
        "count": len(product_rows) + len(meal_rows),
    }


def _entry_row(entry: dict[str, Any]) -> dict[str, Any]:
    return {
        "name": entry.get("name"),
        "calories": entry.get("calories"),
        "protein": entry.get("protein"),
        "time": _hhmm(entry.get("addedAt")),
    }


async def _tool_edit_entry(
    db: Session, user_id: str, args: dict[str, Any], today: date
) -> dict[str, Any]:
    query = str(args.get("match") or "").strip()
    if not query:
        return {"ok": False, "error": "missing_match", "message": "צריך חלק מהשם של הרשומה"}
    matches = store.find_today_entries(db, user_id, query, today)
    if not matches:
        return {
            "ok": False,
            "error": "not_found",
            "today": [_entry_row(entry) for entry in store.find_today_entries(db, user_id, "", today)],
        }
    if len(matches) > 1:
        return {
            "ok": False,
            "error": "ambiguous",
            "candidates": [_entry_row(entry) for entry in matches],
            "message": "יש כמה התאמות — שאל איזו מהן",
        }

    changes = {
        key: args.get(key)
        for key in ("name", "calories", "protein", "carbohydrates", "fat")
        if args.get(key) is not None
    }
    if not changes:
        return {"ok": False, "error": "missing_changes", "message": "לא נשלח מה לשנות"}

    updated = store.update_entry(db, user_id, str(matches[0].get("id")), changes, today)
    if updated is None:
        return {"ok": False, "error": "not_found"}
    tracker = store.get_today_tracker(db, user_id, today)
    return {"ok": True, "entry": _entry_row(updated), "today": store.day_summary(tracker)}


async def _tool_delete_entry(
    db: Session, user_id: str, args: dict[str, Any], today: date
) -> dict[str, Any]:
    query = str(args.get("match") or "").strip()
    if not query:
        return {"ok": False, "error": "missing_match", "message": "צריך חלק מהשם של הרשומה"}
    matches = store.find_today_entries(db, user_id, query, today)
    if not matches:
        return {
            "ok": False,
            "error": "not_found",
            "today": [_entry_row(entry) for entry in store.find_today_entries(db, user_id, "", today)],
        }
    if len(matches) > 1:
        return {
            "ok": False,
            "error": "ambiguous",
            "candidates": [_entry_row(entry) for entry in matches],
            "message": "יש כמה התאמות — שאל איזו מהן",
        }

    deleted = store.delete_entry(db, user_id, str(matches[0].get("id")), today)
    tracker = store.get_today_tracker(db, user_id, today)
    return {
        "ok": deleted,
        "deleted": _entry_row(matches[0]),
        "today": store.day_summary(tracker),
    }


async def _tool_add_water(
    db: Session, user_id: str, args: dict[str, Any], today: date
) -> dict[str, Any]:
    amount = args.get("amount_ml")
    if not isinstance(amount, (int, float)) or isinstance(amount, bool) or amount <= 0:
        amount = store.CUP_ML
    if amount > 5000:
        return {"ok": False, "error": "implausible_amount"}
    return {"ok": True, **store.add_water(db, user_id, float(amount), today)}


# Own data only: the resolved user id comes from the chat link and is never
# taken from a message or from a model-produced argument.
_FORBIDDEN_ARG_KEYS = frozenset(
    {"user_id", "userid", "user", "account_id", "trainee_id", "coach_id", "email"}
)

TOOL_HANDLERS: dict[str, ToolHandler] = {
    "lookup_food": _tool_lookup_food,
    "log_meal": _tool_log_meal,
    "today_totals": _tool_today_totals,
    "week_summary": _tool_week_summary,
    "body_stats": _tool_body_stats,
    "workout_summary": _tool_workout_summary,
    "log_workout": _tool_log_workout,
    "edit_entry": _tool_edit_entry,
    "delete_entry": _tool_delete_entry,
    "add_water": _tool_add_water,
    "library": _tool_library,
}


FALLBACK_REPLY = "משהו השתבש אצלי. נסה שוב בעוד רגע."
NOT_CONFIGURED_REPLY = "הבוט לא מוגדר כרגע (חסר מפתח OpenAI)."


# ---------------------------------------------------------------------------
# Loop
# ---------------------------------------------------------------------------


def _model_options() -> dict[str, Any]:
    """Same provider quirks as the app's AI fallback (see ai_fallback.py)."""
    model = settings.openai_model
    is_luna = model == "gpt-6-luna" or model.startswith("gpt-6-luna-")
    if is_luna:
        return {"extra_body": {"reasoning_effort": "none", "max_completion_tokens": 800}}
    return {"temperature": 0.2, "max_tokens": 800}


async def _run_tool(db: Session, user_id: str, name: str, args: dict[str, Any], today: date) -> dict[str, Any]:
    # Refuse anything that tries to name an account: the caller's user id is the
    # only identity a tool ever runs as.
    offending = _FORBIDDEN_ARG_KEYS & {str(key).strip().lower() for key in args}
    if offending:
        logger.warning("Rejected chat tool args that name an account: %s", sorted(offending))
        return {"ok": False, "error": "user scoping is fixed by the linked account"}

    handler = TOOL_HANDLERS.get(name)
    if handler is None:
        return {"ok": False, "error": f"unknown tool {name!r}"}
    try:
        return await handler(db, user_id, args, today)
    except Exception:  # noqa: BLE001 — a failing tool must not kill the reply
        logger.exception("chat tool %s failed", name)
        return {"ok": False, "error": "tool_failed"}


def _parse_args(raw: str | None) -> dict[str, Any]:
    if not raw:
        return {}
    try:
        parsed = json.loads(raw)
    except (TypeError, ValueError):
        return {}
    return parsed if isinstance(parsed, dict) else {}


async def run_agent(db: Session, user: User, text: str, today: date | None = None) -> str:
    """Answer one inbound message for one user. Returns the reply text."""
    if not settings.openai_api_key:
        logger.warning("OPENAI_API_KEY is not set; the chat agent cannot answer.")
        return NOT_CONFIGURED_REPLY

    try:
        from openai import AsyncOpenAI
    except ImportError:
        logger.warning("openai package is not installed; the chat agent cannot answer.")
        return NOT_CONFIGURED_REPLY

    today = today or store.today_local()
    client = AsyncOpenAI(api_key=settings.openai_api_key)
    messages: list[dict[str, Any]] = [
        {"role": "system", "content": SYSTEM_PROMPT.format(today=today.isoformat())},
        {"role": "user", "content": text},
    ]

    try:
        for _ in range(settings.chat_agent_max_rounds):
            response = await asyncio.wait_for(
                client.chat.completions.create(
                    model=settings.openai_model,
                    messages=messages,
                    tools=TOOLS,
                    tool_choice="auto",
                    **_model_options(),
                ),
                timeout=TOOL_TIMEOUT_SECONDS,
            )
            choice = response.choices[0]
            message = choice.message
            tool_calls = list(message.tool_calls or [])

            if not tool_calls:
                content = (message.content or "").strip()
                return content or FALLBACK_REPLY

            messages.append(
                {
                    "role": "assistant",
                    "content": message.content or "",
                    "tool_calls": [
                        {
                            "id": call.id,
                            "type": "function",
                            "function": {
                                "name": call.function.name,
                                "arguments": call.function.arguments or "{}",
                            },
                        }
                        for call in tool_calls
                    ],
                }
            )
            for call in tool_calls:
                result = await _run_tool(
                    db,
                    user.id,
                    call.function.name,
                    _parse_args(call.function.arguments),
                    today,
                )
                messages.append(
                    {
                        "role": "tool",
                        "tool_call_id": call.id,
                        "content": json.dumps(result, ensure_ascii=False),
                    }
                )

        # Out of rounds: fall back to a plain answer without tools.
        response = await asyncio.wait_for(
            client.chat.completions.create(
                model=settings.openai_model,
                messages=messages
                + [{"role": "system", "content": "ענה עכשיו בקצרה בלי כלים."}],
                **_model_options(),
            ),
            timeout=TOOL_TIMEOUT_SECONDS,
        )
        content = (response.choices[0].message.content or "").strip()
        return content or FALLBACK_REPLY
    except asyncio.TimeoutError:
        logger.warning("chat agent timed out for user %s", user.id)
        return FALLBACK_REPLY
    except Exception:  # noqa: BLE001
        logger.exception("chat agent failed for user %s", user.id)
        return FALLBACK_REPLY
