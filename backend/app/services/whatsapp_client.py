"""Minimal client for the WhatsApp Cloud API send endpoint.

Only text replies are needed: the bot answers with plain text (WhatsApp's own
*bold* / _italic_ markup works, but the agent prompt keeps replies short).
"""
from __future__ import annotations

import logging

import httpx

from app.core.config import settings

logger = logging.getLogger(__name__)

GRAPH_BASE = "https://graph.facebook.com"
# WhatsApp rejects text bodies over 4096 characters.
MAX_TEXT_LEN = 4000


class WhatsAppSendError(RuntimeError):
    """Raised when the Cloud API refuses a message."""


def is_configured() -> bool:
    return bool(settings.whatsapp_token and settings.whatsapp_phone_number_id)


async def send_text(phone: str, text: str) -> None:
    """Send one text message to ``phone`` (digits, with country code)."""
    if not is_configured():
        raise WhatsAppSendError("WhatsApp Cloud API is not configured")
    body = (text or "").strip()
    if not body:
        return
    if len(body) > MAX_TEXT_LEN:
        body = body[: MAX_TEXT_LEN - 1] + "…"

    url = (
        f"{GRAPH_BASE}/{settings.whatsapp_graph_version}/"
        f"{settings.whatsapp_phone_number_id}/messages"
    )
    payload = {
        "messaging_product": "whatsapp",
        "recipient_type": "individual",
        "to": phone,
        "type": "text",
        "text": {"preview_url": False, "body": body},
    }
    headers = {"Authorization": f"Bearer {settings.whatsapp_token}"}

    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.post(url, json=payload, headers=headers)
    if resp.status_code >= 400:
        logger.warning(
            "WhatsApp send failed (%s): %s", resp.status_code, resp.text[:500]
        )
        raise WhatsAppSendError(f"WhatsApp send failed with {resp.status_code}")
