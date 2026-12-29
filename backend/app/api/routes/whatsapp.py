"""WhatsApp Cloud API transport: webhook + account linking.

GET  /whatsapp/webhook     — Meta's verification handshake
POST /whatsapp/webhook     — inbound messages (signature-checked, multi-tenant)
GET  /whatsapp/link        — link status for the signed-in user
POST /whatsapp/link-code   — issue a one-time 6-digit code to send to the bot
DELETE /whatsapp/link      — unlink this account's phone

This module owns only what is WhatsApp-specific: Meta's handshake, the
signature check, the Cloud API sender and the phone link. Resolving a sender to
an account, the linking flow and the agent call are shared with Telegram
(``services/chat_link.py``, ``services/chat_inbound.py``); the code issued here
works on either transport.

Every inbound message is resolved to a user through ``whatsapp_links``; with no
link the bot explains how to link and touches no data. Replies are sent from a
background task so Meta always gets its 200 quickly.
"""
from __future__ import annotations

import datetime
import hmac
import json
import logging
import re
import secrets
from typing import Annotated, Any, Iterator

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, status
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.api.routes.auth import get_current_user
from app.core.config import settings
from app.db.database import get_db
from app.db.models import User, WhatsAppLink
from app.services import chat_guard as guard
from app.services import chat_inbound, chat_link
from app.services.chat_link import Channel, hash_link_code
from app.services.whatsapp_client import WhatsAppSendError, send_text
from app.services.whatsapp_signature import SIGNATURE_HEADER, verify_signature

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/whatsapp", tags=["whatsapp"])



# ---------------------------------------------------------------------------
# Schemas
# ---------------------------------------------------------------------------


class LinkStatusOut(BaseModel):
    linked: bool
    phone: str | None = None
    code_expires_at: datetime.datetime | None = None
    # False while the Cloud API env vars are missing: the app hides the row so
    # nobody creates a code for a bot that cannot answer.
    configured: bool = True


class LinkCodeOut(BaseModel):
    code: str
    expires_at: datetime.datetime
    phone: str | None = None


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def normalize_phone(raw: str | None) -> str:
    """Digits only, as WhatsApp sends the ``from`` field ("972524357727")."""
    return re.sub(r"\D", "", raw or "")


def is_configured() -> bool:
    """True only when every env var the bot needs to work is present."""
    return bool(
        settings.whatsapp_token
        and settings.whatsapp_phone_number_id
        and settings.whatsapp_app_secret
        and settings.whatsapp_verify_token
    )


def _row_for_user(db: Session, user_id: str) -> WhatsAppLink | None:
    return db.query(WhatsAppLink).filter(WhatsAppLink.user_id == user_id).first()


def _iter_text_messages(payload: Any) -> Iterator[tuple[str, str, str | None]]:
    """Yield ``(phone, text, message_id)`` for text messages only."""
    if not isinstance(payload, dict):
        return
    entries = payload.get("entry")
    if not isinstance(entries, list):
        return
    for entry in entries:
        changes = entry.get("changes") if isinstance(entry, dict) else None
        if not isinstance(changes, list):
            continue
        for change in changes:
            value = change.get("value") if isinstance(change, dict) else None
            messages = value.get("messages") if isinstance(value, dict) else None
            if not isinstance(messages, list):
                continue
            for message in messages:
                if not isinstance(message, dict) or message.get("type") != "text":
                    continue
                phone = normalize_phone(str(message.get("from") or ""))
                text = ((message.get("text") or {}).get("body") or "").strip()
                if not phone or not text:
                    continue
                yield phone, text, message.get("id")


async def _send(phone: str, text: str) -> None:
    try:
        await send_text(phone, text)
    except WhatsAppSendError:
        logger.warning("Could not deliver a WhatsApp reply to %s", chat_link.mask_tail(phone))


# ---------------------------------------------------------------------------
# Inbound processing
# ---------------------------------------------------------------------------


async def process_inbound(phone: str, text: str) -> None:
    """Handle one inbound text through the shared chat dispatch."""
    await chat_inbound.handle_text(Channel.WHATSAPP, phone, text, _send)


# ---------------------------------------------------------------------------
# Webhook endpoints
# ---------------------------------------------------------------------------


@router.get("/webhook", response_class=PlainTextResponse)
def verify_webhook(request: Request) -> str:
    """Meta's subscription handshake: echo hub.challenge when the token matches."""
    params = request.query_params
    mode = params.get("hub.mode", "")
    token = params.get("hub.verify_token", "")
    challenge = params.get("hub.challenge", "")
    expected = settings.whatsapp_verify_token
    if not expected or mode != "subscribe" or not hmac.compare_digest(token, expected):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="verification failed"
        )
    return challenge


@router.post("/webhook")
async def receive_webhook(request: Request, background_tasks: BackgroundTasks) -> dict[str, str]:
    """Verify the signature, then queue each text message for handling."""
    raw = await request.body()

    if not settings.whatsapp_app_secret:
        # No secret configured: refuse rather than accept unverified payloads.
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="whatsapp webhook is not configured",
        )
    if not verify_signature(raw, request.headers.get(SIGNATURE_HEADER), settings.whatsapp_app_secret):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="invalid signature"
        )

    try:
        payload = json.loads(raw)
    except (TypeError, ValueError):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="invalid payload"
        )

    for phone, text, message_id in _iter_text_messages(payload):
        if guard.is_duplicate_message(message_id):
            continue
        if not guard.allow_message(
            chat_link.guard_key(Channel.WHATSAPP, phone),
            settings.whatsapp_rate_limit_per_minute,
        ):
            logger.warning("Rate limit hit for %s; dropping message.", chat_link.mask_tail(phone))
            continue
        background_tasks.add_task(process_inbound, phone, text)

    return {"status": "ok"}


# ---------------------------------------------------------------------------
# Linking endpoints (signed-in app users)
# ---------------------------------------------------------------------------


@router.get("/link", response_model=LinkStatusOut)
def get_link_status(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Session = Depends(get_db),
) -> LinkStatusOut:
    row = _row_for_user(db, current_user.id)
    linked = bool(row and row.phone and row.verified_at)
    return LinkStatusOut(
        linked=linked,
        phone=chat_link.mask_tail(row.phone) if linked else None,
        code_expires_at=None if linked else (row.code_expires_at if row else None),
        configured=is_configured(),
    )


@router.post("/link-code", response_model=LinkCodeOut)
def create_link_code(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Session = Depends(get_db),
) -> LinkCodeOut:
    """Issue a fresh one-time code, replacing any earlier one."""
    code = f"{secrets.randbelow(1_000_000):06d}"
    now = datetime.datetime.now(datetime.timezone.utc)
    expires_at = now + datetime.timedelta(minutes=settings.link_code_ttl_minutes)

    row = _row_for_user(db, current_user.id)
    if row is None:
        row = WhatsAppLink(user_id=current_user.id)
        db.add(row)
    row.link_code_hash = hash_link_code(code)
    row.code_created_at = now
    row.code_expires_at = expires_at
    db.commit()

    return LinkCodeOut(
        code=code,
        expires_at=expires_at,
        phone=chat_link.mask_tail(row.phone) if row.verified_at else None,
    )


@router.delete("/link", response_model=LinkStatusOut)
def unlink(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Session = Depends(get_db),
) -> LinkStatusOut:
    row = _row_for_user(db, current_user.id)
    if row is not None:
        row.phone = None
        row.verified_at = None
        row.link_code_hash = None
        row.code_expires_at = None
        row.code_created_at = None
        db.commit()
    return LinkStatusOut(linked=False, configured=is_configured())
