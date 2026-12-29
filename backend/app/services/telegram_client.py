"""Minimal client for the Telegram Bot API.

Only text replies are needed, so this talks to ``sendMessage`` over plain HTTP
with the ``httpx`` the backend already ships — no Bot API library and no long
polling (the bot is webhook-driven).
"""
from __future__ import annotations

import logging

import httpx

from app.core.config import settings

logger = logging.getLogger(__name__)

# Telegram rejects text bodies over 4096 characters.
MAX_TEXT_LEN = 4000


class TelegramSendError(RuntimeError):
    """Raised when the Bot API refuses a message."""


def is_configured() -> bool:
    return bool(settings.telegram_bot_token)


def _chat_id(chat_id: str) -> int | str:
    """Telegram takes the numeric id; keep a non-numeric id as-is for stubs."""
    try:
        return int(chat_id)
    except (TypeError, ValueError):
        return chat_id


async def send_text(chat_id: str, text: str) -> None:
    """Send one text message to ``chat_id``."""
    if not is_configured():
        raise TelegramSendError("Telegram bot token is not configured")
    body = (text or "").strip()
    if not body:
        return
    if len(body) > MAX_TEXT_LEN:
        body = body[: MAX_TEXT_LEN - 1] + "…"

    url = f"{settings.telegram_api_base.rstrip('/')}/bot{settings.telegram_bot_token}/sendMessage"
    payload = {
        "chat_id": _chat_id(chat_id),
        "text": body,
        "disable_web_page_preview": True,
    }

    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.post(url, json=payload)
    if resp.status_code >= 400:
        logger.warning("Telegram send failed (%s): %s", resp.status_code, resp.text[:500])
        raise TelegramSendError(f"Telegram send failed with {resp.status_code}")
