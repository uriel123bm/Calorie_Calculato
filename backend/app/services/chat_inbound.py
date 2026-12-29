"""One inbound text in, one reply out — the dispatch every transport shares.

A transport module only has to verify its own request, normalize the payload to
``(channel, external_id, text)``, and hand in a ``send`` coroutine. Everything
below — link resolution, the linking flow, the agent call and the reply — is
channel-neutral, so WhatsApp and Telegram cannot drift apart.
"""
from __future__ import annotations

import logging
from typing import Awaitable, Callable

from sqlalchemy.orm import Session

from app.db.database import SessionLocal
from app.services import chat_guard as guard
from app.services import chat_link
from app.services.chat_agent import run_agent
from app.services.chat_link import Channel

logger = logging.getLogger(__name__)

# send(external_id, text) — delivers one reply on the transport that woke us.
SendFn = Callable[[str, str], Awaitable[None]]


async def handle_text(
    channel: Channel, external_id: str, text: str, send: SendFn
) -> None:
    """Handle one inbound text: link the sender, or run the agent as that user."""
    db = SessionLocal()
    try:
        user = chat_link.linked_user(db, channel, external_id)
        if user is None:
            await _handle_unlinked(db, channel, external_id, text, send)
            return

        if chat_link.extract_code(text):
            await send(external_id, chat_link.ALREADY_LINKED_TEXT)
            return

        reply = await run_agent(db, user, text)
        await send(external_id, reply)
    except Exception:  # noqa: BLE001 — a webhook failure must never crash the app
        logger.exception("%s inbound processing failed", channel.value)
    finally:
        db.close()


async def _handle_unlinked(
    db: Session, channel: Channel, external_id: str, text: str, send: SendFn
) -> None:
    """Before a link exists the only handled message shape is the 6-digit code."""
    identity = chat_link.guard_key(channel, external_id)
    code = chat_link.extract_code(text)
    if code is None:
        if guard.allow_link_help(identity):
            await send(external_id, chat_link.LINK_HELP_TEXT[channel])
        return

    if not guard.allow_code_attempt():
        logger.warning("Too many wrong link-code attempts; dropping this one.")
        return

    if chat_link.claim_code(db, channel, external_id, code):
        await send(external_id, chat_link.LINKED_TEXT)
        return
    await send(external_id, chat_link.INVALID_CODE_TEXT)
