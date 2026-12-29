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
import json
import logging
from datetime import date
from typing import Any, Awaitable, Callable

from sqlalchemy.orm import Session

from app.core.config import settings
from app.db.models import User
from app.models.ingredient import NutritionPer100g
from app.services import user_data_store as store
from app.services.calculator import for_quantity
from app.services.nutrition_lookup import lookup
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
                "Look up nutrition per 100 g for a food name (Hebrew or English) in the "
                "app's local dataset and Open Food Facts. Optionally scale it to a portion."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "name": {"type": "string", "description": "Food or product name"},
                    "grams": {
                        "type": "number",
                        "description": "Optional portion weight in grams to scale the result to",
                    },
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
                "Add one entry to today's food journal. Use numbers from lookup_food or "
                "numbers the user gave you. Never guess values."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "name": {"type": "string", "description": "What was eaten, as the user said it"},
                    "calories": {"type": "number"},
                    "protein": {"type": "number", "description": "grams"},
                    "carbohydrates": {"type": "number", "description": "grams"},
                    "fat": {"type": "number", "description": "grams"},
                    "portion": {
                        "type": "string",
                        "description": "Short portion description, e.g. '150 גרם' or '2 יחידות'",
                    },
                    "items": {
                        "type": "array",
                        "description": "Optional breakdown of the meal into ingredients",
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
                "required": ["name", "calories"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "today_totals",
            "description": "Today's calorie target, what was eaten so far and what is left.",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "week_summary",
            "description": "Summary of the last 7 logged days (averages, protein, a tip).",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "add_water",
            "description": "Add water to today's tracker. One cup is 180 ml.",
            "parameters": {
                "type": "object",
                "properties": {
                    "amount_ml": {
                        "type": "number",
                        "description": "Millilitres to add; default 180 (one cup)",
                    }
                },
            },
        },
    },
]

SYSTEM_PROMPT = """אתה העוזר של אפליקציית מעקב הקלוריות של המשתמש, ומדבר איתו בצ'אט (וואטסאפ או טלגרם).
תפקידך: לרשום מה שהוא אוכל ושותה ביומן שלו, ולדווח לו איפה הוא עומד מול היעד.

חוקים:
1. עברית, קצר ויבש: עד שלוש שורות. בלי הקדמות ובלי סיכומים מיותרים.
2. אסור להמציא ערכים תזונתיים. לפני רישום ארוחה השתמש ב-lookup_food. אם הוא מחזיר found=false — אמור שלא מצאת, בקש מהמשתמש ערכים או כמות, ואל תרשום כלום.
3. אם המשתמש נותן ערכים בעצמו (מהתווית), רשום בדיוק אותם.
4. אם הכמות חסרה (למשל "אכלתי חביתה"), שאל בתור אחד. אם ברור מההקשר (ביצה = יחידה, כוס = 180 מ"ל) אפשר להניח הנחה סבירה ולציין אותה בקצרה.
5. אחרי רישום דווח מה נרשם ומה נשאר היום (מ-today_totals).
6. מים: add_water במ"ל. "כוס" = 180 מ"ל, "בקבוק" = 500 מ"ל.
7. יש לך רק את הכלים האלה: רישום אוכל, סיכום יומי, סיכום שבועי, מים. אין לך אימונים, מתכונים או עריכת יעד — אם מבקשים, אמור בקצרה שאין לך את זה כרגע.
8. אם ההודעה לא קשורה לאוכל או מים, ענה במשפט אחד שאתה רושם אוכל ומים.
9. תאריך היום: {today}."""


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


async def _tool_lookup_food(
    db: Session, user_id: str, args: dict[str, Any], today: date
) -> dict[str, Any]:
    name = str(args.get("name") or "").strip()
    if not name:
        return {"found": False, "error": "missing name"}
    result = await lookup(name)
    if result is None:
        return {"found": False, "query": name}

    payload: dict[str, Any] = {
        "found": True,
        "query": name,
        "matched_name": result.matched_name,
        "source": result.source,
        "confidence": result.confidence,
        "per_100g": _per_100g_dict(result.nutrition),
        "needs_confirmation": result.needs_confirmation,
    }
    if result.unit_weight_g:
        payload["unit_weight_g"] = result.unit_weight_g
    grams = args.get("grams")
    if isinstance(grams, (int, float)) and not isinstance(grams, bool) and grams > 0:
        payload["portion_grams"] = float(grams)
        payload["for_portion"] = _per_100g_dict(
            for_quantity(result.nutrition, float(grams))
        )
    return payload


async def _tool_log_meal(
    db: Session, user_id: str, args: dict[str, Any], today: date
) -> dict[str, Any]:
    name = str(args.get("name") or "").strip()
    if not name:
        return {"ok": False, "error": "missing name"}

    portion = str(args.get("portion") or "").strip()
    raw_items = args.get("items")
    items: list[dict[str, Any]] = [
        item for item in raw_items if isinstance(item, dict)
    ] if isinstance(raw_items, list) else []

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
            grams = item.get("grams")
            if isinstance(grams, (int, float)) and not isinstance(grams, bool) and grams > 0:
                line["detail"] = f"{round(float(grams), 1):g} גרם"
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
        # Zeroes here mean "no numbers", not "zero calories" — ask instead.
        return {"ok": False, "error": "no_nutrition", "message": "חסרים ערכים תזונתיים"}
    if nutrition["calories"] > MAX_ENTRY_CALORIES:
        return {
            "ok": False,
            "error": "implausible_calories",
            "message": "הערך הקלורי גבוה מדי לפריט אחד",
        }

    entry = store.build_entry(
        name=name,
        calories=nutrition["calories"],
        protein=nutrition["protein"],
        carbohydrates=nutrition["carbohydrates"],
        fat=nutrition["fat"],
        lines=lines or None,
    )
    if portion:
        entry["name"] = f"{name} ({portion})"
    tracker = store.append_entry(db, user_id, entry, today)
    return {"ok": True, "logged": entry, "today": store.day_summary(tracker)}


async def _tool_today_totals(
    db: Session, user_id: str, args: dict[str, Any], today: date
) -> dict[str, Any]:
    tracker = store.get_today_tracker(db, user_id, today)
    return store.day_summary(tracker)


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
    "add_water": _tool_add_water,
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
