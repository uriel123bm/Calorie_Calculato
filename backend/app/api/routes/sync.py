"""
Cross-device user-data sync.

The frontend mirrors a small set of localStorage buckets ("tracker",
"history", "recipes", "meals", "products", "body", "workouts") into
the `user_data` table so users see the same data on every device they
log in from.

GET  /sync         → return all buckets for the current user
PUT  /sync         → upsert any subset of buckets sent by the client
"""
from __future__ import annotations

import json
import math
from datetime import datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, field_validator
from sqlalchemy.orm import Session

from app.api.routes.auth import get_current_user
from app.db.database import get_db
from app.db.models import User, UserData
from app.services.reminders import sanitize_reminder_times

router = APIRouter(prefix="/sync", tags=["sync"])

# Whitelist of bucket keys the API will accept. Anything else is rejected so
# clients can't pollute the table with arbitrary keys.
ALLOWED_KEYS: set[str] = {
    "tracker",
    "history",
    "recipes",
    "meals",
    "settings",         # user preferences (theme, etc.)
    "products",         # personal products library
    "body",             # body metrics + weight log
    "workouts",         # workouts + weekly planning
    "water",            # daily water intake tracker
    "vitamins_config",  # list of VitaminConfig objects
    "vitamins_log",     # list of VitaminLog objects (per-day taken status)
    "personal_plan",    # TDEE questionnaire answers + calculated result
    "workout_log",      # workout sessions: exercises, sets, weight/reps/status
}

# Hard cap per blob to keep DB rows small (50 KB is plenty for years of usage).
MAX_BLOB_BYTES = 50_000


def _coerce_number(value: Any, default: float = 0.0) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError):
        return default
    # NaN/Infinity would be stored as non-standard JSON and break every later GET /sync.
    return number if math.isfinite(number) else default


def _coerce_daily_entry(value: Any) -> dict[str, Any] | None:
    if not isinstance(value, dict):
        return None
    entry_id = value.get("id")
    name = value.get("name")
    if not isinstance(entry_id, str) or not entry_id.strip():
        return None
    if not isinstance(name, str):
        name = "פריט"
    cleaned: dict[str, Any] = {
        "id": entry_id,
        "name": name.strip() or "פריט",
        "calories": max(0.0, _coerce_number(value.get("calories"), 0.0)),
        "protein": max(0.0, _coerce_number(value.get("protein"), 0.0)),
        "carbohydrates": max(0.0, _coerce_number(value.get("carbohydrates"), 0.0)),
        "fat": max(0.0, _coerce_number(value.get("fat"), 0.0)),
        "addedAt": int(_coerce_number(value.get("addedAt"), 0)),
    }
    lines = value.get("lines")
    if isinstance(lines, list):
        clean_lines: list[dict[str, Any]] = []
        for line in lines:
            if not isinstance(line, dict):
                continue
            line_name = line.get("name")
            if not isinstance(line_name, str) or not line_name.strip():
                continue
            clean_lines.append(
                {
                    "name": line_name.strip(),
                    "calories": max(0.0, _coerce_number(line.get("calories"), 0.0)),
                    "protein": max(0.0, _coerce_number(line.get("protein"), 0.0)),
                    "carbohydrates": max(0.0, _coerce_number(line.get("carbohydrates"), 0.0)),
                    "fat": max(0.0, _coerce_number(line.get("fat"), 0.0)),
                    "detail": str(line.get("detail", "")).strip() or None,
                }
            )
        if clean_lines:
            cleaned["lines"] = clean_lines
    return cleaned


def _optional_nonneg_int(value: Any) -> int | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    n = int(value)
    if n < 0:
        return None
    return n


MAX_DELETED_IDS = 300


def _with_deleted_ids(payload: dict[str, Any], source: dict[str, Any]) -> dict[str, Any]:
    """Keep the client's deletion markers so other devices don't resurrect deleted entries."""
    ids = source.get("deletedIds")
    if isinstance(ids, list):
        clean = [x for x in ids if isinstance(x, str) and x.strip()][-MAX_DELETED_IDS:]
        if clean:
            payload["deletedIds"] = clean
    return payload


def _with_steps(payload: dict[str, Any], source: dict[str, Any]) -> dict[str, Any]:
    steps = _optional_nonneg_int(source.get("stepsToday"))
    goal = _optional_nonneg_int(source.get("stepsGoal"))
    if steps is not None:
        payload["stepsToday"] = steps
    if goal is not None and goal > 0:
        payload["stepsGoal"] = goal
    return payload


def _coerce_tracker(value: Any) -> dict[str, Any] | None:
    if not isinstance(value, dict):
        return None
    date = value.get("date")
    if not isinstance(date, str):
        return None
    entries = value.get("entries")
    clean_entries: list[dict[str, Any]] = []
    if isinstance(entries, list):
        for entry in entries:
            cleaned = _coerce_daily_entry(entry)
            if cleaned:
                clean_entries.append(cleaned)
    return _with_deleted_ids(
        _with_steps(
            {
                "date": date,
                "targetCalories": max(0, int(_coerce_number(value.get("targetCalories"), 0))),
                "entries": clean_entries,
            },
            value,
        ),
        value,
    )


def _coerce_history(value: Any) -> list[dict[str, Any]] | None:
    if not isinstance(value, list):
        return None
    logs: list[dict[str, Any]] = []
    for item in value:
        if not isinstance(item, dict) or not isinstance(item.get("date"), str):
            continue
        entries: list[dict[str, Any]] = []
        if isinstance(item.get("entries"), list):
            for entry in item["entries"]:
                cleaned = _coerce_daily_entry(entry)
                if cleaned:
                    entries.append(cleaned)
        logs.append(
            _with_deleted_ids(
                _with_steps(
                    {
                        "date": item["date"],
                        "targetCalories": max(0, int(_coerce_number(item.get("targetCalories"), 0))),
                        "entries": entries,
                    },
                    item,
                ),
                item,
            )
        )
    return logs


def _coerce_meals(value: Any) -> list[dict[str, str]] | None:
    if not isinstance(value, list):
        return None
    meals: list[dict[str, str]] = []
    for item in value:
        if not isinstance(item, dict):
            continue
        meal_id = item.get("id")
        name = item.get("name")
        if isinstance(meal_id, str) and meal_id.strip() and isinstance(name, str) and name.strip():
            meals.append({"id": meal_id, "name": name.strip()})
    return meals


def _coerce_recipes(value: Any) -> list[dict[str, Any]] | None:
    if not isinstance(value, list):
        return None
    recipes: list[dict[str, Any]] = []
    for item in value:
        if not isinstance(item, dict):
            continue
        recipe_id = item.get("id")
        name = item.get("name")
        if not isinstance(recipe_id, str) or not recipe_id.strip():
            continue
        if not isinstance(name, str) or not name.strip():
            continue
        recipes.append(item)
    return recipes


def _coerce_products(value: Any) -> list[dict[str, Any]] | None:
    if not isinstance(value, list):
        return None
    products: list[dict[str, Any]] = []
    for item in value:
        if not isinstance(item, dict):
            continue
        product_id = item.get("id")
        name = item.get("name")
        if not isinstance(product_id, str) or not isinstance(name, str):
            continue
        products.append(item)
    return products


def _coerce_body(value: Any) -> dict[str, Any] | None:
    if not isinstance(value, dict):
        return None
    if not all(k in value for k in ("heightCm", "startWeightKg", "currentWeightKg")):
        return None
    cleaned = dict(value)
    log = value.get("log")
    if isinstance(log, list):
        cleaned_log: list[dict[str, Any]] = []
        for entry in log:
            if not isinstance(entry, dict):
                continue
            date = entry.get("date")
            weight = entry.get("weightKg")
            if isinstance(date, str):
                cleaned_log.append(
                    {
                        "date": date,
                        "weightKg": _coerce_number(weight, 0.0),
                        "circumferences": entry.get("circumferences"),
                    }
                )
        cleaned["log"] = cleaned_log
    return cleaned


def _coerce_settings(value: Any) -> dict[str, Any] | None:
    if not isinstance(value, dict):
        return None
    cleaned: dict[str, Any] = {}
    theme = value.get("theme")
    if theme in ("system", "light", "dark"):
        cleaned["theme"] = theme
    targets = value.get("macroTargets")
    if isinstance(targets, dict):
        macros = {k: targets.get(k) for k in ("protein", "carbs", "fat")}
        if all(
            isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) and v >= 0
            for v in macros.values()
        ):
            cleaned["macroTargets"] = macros
    reminder_times = sanitize_reminder_times(value.get("reminderTimes"))
    if reminder_times:
        cleaned["reminderTimes"] = reminder_times
    return cleaned if cleaned else None


def _coerce_workouts(value: Any) -> dict[str, Any] | None:
    if not isinstance(value, dict):
        return None
    entries = value.get("entries")
    clean_entries: list[dict[str, Any]] = []
    if isinstance(entries, list):
        for item in entries:
            if not isinstance(item, dict):
                continue
            if not isinstance(item.get("id"), str) or not isinstance(item.get("date"), str):
                continue
            clean_entries.append(
                {
                    "id": item["id"],
                    "type": str(item.get("type") or "אימון").strip() or "אימון",
                    "durationMin": max(1, int(_coerce_number(item.get("durationMin"), 1))),
                    "date": item["date"],
                    "addedAt": int(_coerce_number(item.get("addedAt"), 0)),
                }
            )
    planned = value.get("plannedDays")
    planned_days = [str(x) for x in planned] if isinstance(planned, list) else []
    return {
        "targetSessions": max(1, int(_coerce_number(value.get("targetSessions"), 3))),
        "lastPromptWeek": value.get("lastPromptWeek"),
        "weeklyFeatureSeen": bool(value.get("weeklyFeatureSeen")),
        "plannedDays": planned_days[:7],
        "entries": clean_entries,
    }


def _optional_nonneg_number(value: Any) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    number = float(value)
    if not math.isfinite(number) or number < 0:
        return None
    return number


MAX_WORKOUT_SESSIONS = 1000
MAX_WORKOUT_EXERCISES = 60
MAX_WORKOUT_SETS = 30
WORKOUT_SET_STATUSES = {"done", "partial", "missed"}


def _coerce_workout_log(value: Any) -> dict[str, Any] | None:
    if not isinstance(value, dict):
        return None
    sessions = value.get("sessions")
    if not isinstance(sessions, list):
        return None
    clean_sessions: list[dict[str, Any]] = []
    for item in sessions[:MAX_WORKOUT_SESSIONS]:
        if not isinstance(item, dict):
            continue
        session_id = item.get("id")
        session_date = item.get("date")
        if not isinstance(session_id, str) or not session_id.strip():
            continue
        if not isinstance(session_date, str) or not session_date.strip():
            continue
        clean_exercises: list[dict[str, Any]] = []
        raw_exercises = item.get("exercises")
        if isinstance(raw_exercises, list):
            for exercise in raw_exercises[:MAX_WORKOUT_EXERCISES]:
                if not isinstance(exercise, dict):
                    continue
                name = exercise.get("name")
                if not isinstance(name, str) or not name.strip():
                    continue
                clean_sets: list[dict[str, Any]] = []
                raw_sets = exercise.get("sets")
                if isinstance(raw_sets, list):
                    for raw_set in raw_sets[:MAX_WORKOUT_SETS]:
                        if not isinstance(raw_set, dict):
                            continue
                        status = raw_set.get("status")
                        cleaned_set: dict[str, Any] = {
                            "id": str(raw_set.get("id") or ""),
                            "weightKg": _optional_nonneg_number(raw_set.get("weightKg")),
                            "reps": _optional_nonneg_int(raw_set.get("reps")),
                            "status": status if status in WORKOUT_SET_STATUSES else None,
                        }
                        if raw_set.get("failed"):
                            cleaned_set["failed"] = True
                        clean_sets.append(cleaned_set)
                planned = exercise.get("plannedReps")
                planned_reps: list[Any] = []
                if isinstance(planned, list):
                    for target in planned[:MAX_WORKOUT_SETS]:
                        if target == "max":
                            planned_reps.append("max")
                        else:
                            number = _optional_nonneg_int(target)
                            if number is not None:
                                planned_reps.append(number)
                note = exercise.get("note")
                source = exercise.get("source")
                clean_exercises.append(
                    {
                        "id": str(exercise.get("id") or ""),
                        "name": name.strip(),
                        "note": note.strip() if isinstance(note, str) and note.strip() else None,
                        "restSec": max(0, int(_coerce_number(exercise.get("restSec"), 0))),
                        "plannedReps": planned_reps,
                        "sets": clean_sets,
                        "source": source if source in ("template", "custom") else "custom",
                    }
                )
        finished_at = _optional_nonneg_int(item.get("finishedAt"))
        clean_sessions.append(
            {
                "id": session_id,
                "date": session_date,
                "templateId": str(item.get("templateId") or ""),
                "name": str(item.get("name") or "אימון").strip() or "אימון",
                "startedAt": int(_coerce_number(item.get("startedAt"), 0)),
                "updatedAt": int(_coerce_number(item.get("updatedAt"), 0)),
                **({"finishedAt": finished_at} if finished_at is not None else {}),
                "exercises": clean_exercises,
            }
        )
    return {"version": 1, "sessions": clean_sessions}


def _coerce_personal_plan(value: Any) -> dict[str, Any] | None:
    if not isinstance(value, dict):
        return None
    if not isinstance(value.get("completedAt"), (int, float)):
        return None
    if not isinstance(value.get("answers"), dict) or not isinstance(value.get("result"), dict):
        return None
    return value


class SyncBuckets(BaseModel):
    tracker:        Any | None = None
    history:        Any | None = None
    recipes:        Any | None = None
    meals:          Any | None = None
    settings:       Any | None = None
    products:       Any | None = None
    body:           Any | None = None
    workouts:       Any | None = None
    water:          Any | None = None
    vitamins_config: Any | None = None
    vitamins_log:   Any | None = None
    personal_plan:  Any | None = None
    workout_log:    Any | None = None

    @field_validator("tracker", mode="before")
    @classmethod
    def _validate_tracker(cls, value: Any) -> Any:
        return _coerce_tracker(value)

    @field_validator("history", mode="before")
    @classmethod
    def _validate_history(cls, value: Any) -> Any:
        return _coerce_history(value)

    @field_validator("meals", mode="before")
    @classmethod
    def _validate_meals(cls, value: Any) -> Any:
        return _coerce_meals(value)

    @field_validator("recipes", mode="before")
    @classmethod
    def _validate_recipes(cls, value: Any) -> Any:
        return _coerce_recipes(value)

    @field_validator("settings", mode="before")
    @classmethod
    def _validate_settings(cls, value: Any) -> Any:
        return _coerce_settings(value)

    @field_validator("products", mode="before")
    @classmethod
    def _validate_products(cls, value: Any) -> Any:
        return _coerce_products(value)

    @field_validator("body", mode="before")
    @classmethod
    def _validate_body(cls, value: Any) -> Any:
        return _coerce_body(value)

    @field_validator("workouts", mode="before")
    @classmethod
    def _validate_workouts(cls, value: Any) -> Any:
        return _coerce_workouts(value)

    @field_validator("personal_plan", mode="before")
    @classmethod
    def _validate_personal_plan(cls, value: Any) -> Any:
        return _coerce_personal_plan(value)

    @field_validator("workout_log", mode="before")
    @classmethod
    def _validate_workout_log(cls, value: Any) -> Any:
        return _coerce_workout_log(value)


class SyncResponse(BaseModel):
    tracker:        Any | None = None
    history:        Any | None = None
    recipes:        Any | None = None
    meals:          Any | None = None
    settings:       Any | None = None
    products:       Any | None = None
    body:           Any | None = None
    workouts:       Any | None = None
    water:          Any | None = None
    vitamins_config: Any | None = None
    vitamins_log:   Any | None = None
    personal_plan:  Any | None = None
    workout_log:    Any | None = None
    updated_at:     datetime | None = None


def _decode(value_json: str) -> Any:
    try:
        return json.loads(value_json)
    except (TypeError, ValueError):
        return None


@router.get("", response_model=SyncResponse)
def get_sync(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Session = Depends(get_db),
) -> SyncResponse:
    rows = (
        db.query(UserData)
        .filter(UserData.user_id == current_user.id)
        .filter(UserData.key.in_(ALLOWED_KEYS))
        .all()
    )
    by_key: dict[str, UserData] = {r.key: r for r in rows}

    latest = max((r.updated_at for r in rows), default=None)

    def _get(key: str) -> Any:
        return _decode(by_key[key].value_json) if key in by_key else None

    return SyncResponse(
        tracker=_get("tracker"),
        history=_get("history"),
        recipes=_get("recipes"),
        meals=_get("meals"),
        settings=_get("settings"),
        products=_get("products"),
        body=_get("body"),
        workouts=_get("workouts"),
        water=_get("water"),
        vitamins_config=_get("vitamins_config"),
        vitamins_log=_get("vitamins_log"),
        personal_plan=_get("personal_plan"),
        workout_log=_get("workout_log"),
        updated_at=latest,
    )


@router.put("", response_model=SyncResponse)
def put_sync(
    body: SyncBuckets,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Session = Depends(get_db),
) -> SyncResponse:
    payload = body.model_dump(exclude_none=False)

    # Look up existing rows once, then upsert in a single transaction.
    existing = {
        r.key: r
        for r in db.query(UserData)
        .filter(UserData.user_id == current_user.id)
        .filter(UserData.key.in_(ALLOWED_KEYS))
        .all()
    }

    for key in ALLOWED_KEYS:
        if key not in payload:
            continue
        value = payload[key]
        if value is None:
            continue
        try:
            value_json = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
        except (TypeError, ValueError):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"ערך לא תקין עבור '{key}'",
            )
        if len(value_json.encode("utf-8")) > MAX_BLOB_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail=f"הנתון של '{key}' גדול מדי",
            )

        row = existing.get(key)
        if row is None:
            row = UserData(user_id=current_user.id, key=key, value_json=value_json)
            db.add(row)
        else:
            row.value_json = value_json

    db.commit()

    return get_sync(current_user=current_user, db=db)
