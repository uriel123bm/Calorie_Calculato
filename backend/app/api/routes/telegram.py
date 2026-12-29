"""Telegram Bot API webhook + account linking.

POST   /telegram/webhook   — inbound updates (secret-token checked, multi-tenant)
GET    /telegram/link      — link status for the signed-in user
DELETE /telegram/link      — unlink this account's Telegram chat

Telegram has no Meta-style approval: the bot is created with BotFather, the
webhook is registered with ``setWebhook`` and every update carries the secret
token we chose, so an unsigned request is refused like an unsigned Meta one.

Every inbound update is resolved to a user through ``telegram_links``; with no
link the bot explains how to link and touches no data. Replies are sent from a
background task so Telegram always gets its 200 quickly.
"""
from __future__ import annotations

import hmac
import json
import logging
from typing import Annotated, Any, Iterator

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, status
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.api.routes.auth import get_current_user
from app.core.config import settings
from app.db.database import get_db
from app.db.models import TelegramLink, User
from app.services import chat_guard as guard
from app.services import chat_inbound
from app.services import chat_link
from app.services.chat_link import Channel
from app.services.telegram_client import TelegramSendError, send_text

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/telegram", tags=["telegram"])

# Telegram echoes this header on every update once it was registered with
# setWebhook's ``secret_token``.
SECRET_HEADER = "X-Telegram-Bot-Api-Secret-Token"


class LinkStatusOut(BaseModel):
    linked: bool
    chat: str | None = None
    configured: bool = True


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def is_configured() -> bool:
    """True only when the bot token and the webhook secret are both present."""
    return bool(settings.telegram_bot_token and settings.telegram_webhook_secret)


def verify_secret(header_value: str | None) -> bool:
    """Constant-time check of the update's secret header; False for a missing one.

    Compared as bytes: ``hmac.compare_digest`` raises on a non-ASCII str, and the
    header is attacker-controlled, so a str compare would answer 500 instead of
    refusing the request.
    """
    expected = settings.telegram_webhook_secret
    if not expected or not header_value:
        return False
    provided = header_value.strip().encode("utf-8", "surrogatepass")
    return hmac.compare_digest(provided, expected.encode("utf-8"))


def _iter_text_messages(payload: Any) -> Iterator[tuple[str, str, str | None]]:
    """Yield ``(chat_id, text, dedupe_id)`` for private text messages only.

    Group and channel updates are ignored: the bot records one person's food
    journal, and a group chat has no single account behind it.
    """
    if not isinstance(payload, dict):
        return
    message = payload.get("message")
    if not isinstance(message, dict):
        return

    sender = message.get("from")
    if isinstance(sender, dict) and sender.get("is_bot"):
        return

    chat = message.get("chat")
    if not isinstance(chat, dict) or chat.get("type") != "private":
        return

    chat_id = chat.get("id")
    if isinstance(chat_id, bool) or not isinstance(chat_id, (int, str)):
        return

    text = str(message.get("text") or "").strip()
    if not text:
        return

    update_id = payload.get("update_id")
    dedupe_id = f"telegram:{update_id}" if update_id is not None else None
    yield str(chat_id), text, dedupe_id


async def _send(chat_id: str, text: str) -> None:
    try:
        await send_text(chat_id, text)
    except TelegramSendError:
        logger.warning("Could not deliver a Telegram reply to %s", chat_id)


async def process_inbound(chat_id: str, text: str) -> None:
    """Handle one inbound text: link, or run the agent scoped to that user."""
    await chat_inbound.handle_text(Channel.TELEGRAM, chat_id, text, _send)


# ---------------------------------------------------------------------------
# Webhook endpoint
# ---------------------------------------------------------------------------


@router.post("/webhook")
async def receive_webhook(
    request: Request, background_tasks: BackgroundTasks
) -> dict[str, bool]:
    """Verify the secret header, then queue the update's text message."""
    raw = await request.body()

    if not settings.telegram_webhook_secret:
        # No secret configured: refuse rather than accept unverified payloads.
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="telegram webhook is not configured",
        )
    if not verify_secret(request.headers.get(SECRET_HEADER)):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="invalid secret token"
        )

    try:
        payload = json.loads(raw)
    except (TypeError, ValueError):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="invalid payload"
        )

    for chat_id, text, dedupe_id in _iter_text_messages(payload):
        if guard.is_duplicate_message(dedupe_id):
            continue
        if not guard.allow_message(
            chat_link.guard_key(Channel.TELEGRAM, chat_id),
            settings.telegram_rate_limit_per_minute,
        ):
            logger.warning("Rate limit hit for a Telegram chat; dropping message.")
            continue
        background_tasks.add_task(process_inbound, chat_id, text)

    return {"ok": True}


# ---------------------------------------------------------------------------
# Linking endpoints (signed-in app users)
# ---------------------------------------------------------------------------


@router.get("/link", response_model=LinkStatusOut)
def get_link_status(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Session = Depends(get_db),
) -> LinkStatusOut:
    row = db.query(TelegramLink).filter(TelegramLink.user_id == current_user.id).first()
    linked = bool(row and row.chat_id and row.verified_at)
    return LinkStatusOut(
        linked=linked,
        chat=chat_link.mask_tail(row.chat_id) if linked else None,
        configured=is_configured(),
    )


@router.delete("/link", response_model=LinkStatusOut)
def unlink(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Session = Depends(get_db),
) -> LinkStatusOut:
    row = db.query(TelegramLink).filter(TelegramLink.user_id == current_user.id).first()
    if row is not None:
        row.chat_id = None
        row.verified_at = None
        db.commit()
    return LinkStatusOut(linked=False, configured=is_configured())
