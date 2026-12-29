"""Channel-neutral account linking, shared by every chat transport.

A link code belongs to the *account*, not to a transport: the app issues one
6-digit code (``POST /whatsapp/link-code``) and the user sends it to the bot on
whichever channel they use. The first transport to receive a live code binds its
own identity and clears the code, so a code works exactly once — on one channel.

Each transport keeps its own identity next to the data that carries it:

* ``whatsapp`` — the sender phone, stored in ``whatsapp_links.phone``
* ``telegram`` — the chat id, stored in ``telegram_links.chat_id``

The code itself (hash + expiry) lives on the account's ``whatsapp_links`` row
for every transport. That table predates Telegram; keeping the code there means
one account has exactly one live code and adding a transport needs no column
migration on the tables that already run in production.
"""
from __future__ import annotations

import datetime
import enum
import hashlib
import hmac
import logging
import re

from sqlalchemy.orm import Session

from app.core.config import settings
from app.db.models import TelegramLink, User, WhatsAppLink

logger = logging.getLogger(__name__)


class Channel(str, enum.Enum):
    """A chat transport the bot speaks."""

    WHATSAPP = "whatsapp"
    TELEGRAM = "telegram"


# "123456" — the only message shape handled before an account is linked, plus
# the deep-link form: t.me/<bot>?start=123456 arrives as "/start 123456".
_CODE_RE = re.compile(r"^\s*(\d{6})\s*$")
_START_CODE_RE = re.compile(r"^\s*/start(?:@\w+)?\s+(\d{6})\s*$", re.IGNORECASE)

LINK_HELP_TEXT: dict[Channel, str] = {
    Channel.WHATSAPP: (
        "היי 👋 כדי לרשום אוכל בוואטסאפ צריך לחבר את המספר לחשבון שלך באפליקציה.\n"
        "1. פתח את האפליקציה ← תפריט ההגדרות (⚙️) ← \"חיבור לוואטסאפ\".\n"
        "2. תיצור שם קוד בן 6 ספרות.\n"
        "3. שלח לי אותו כאן בהודעה.\n"
        "הקוד חד־פעמי ופג תוקף כעבור כמה דקות."
    ),
    Channel.TELEGRAM: (
        "היי 👋 כדי לרשום אוכל בטלגרם צריך לחבר את הצ'אט לחשבון שלך באפליקציה.\n"
        "1. פתח את האפליקציה ← תפריט ההגדרות (⚙️) ← \"חיבור לוואטסאפ\".\n"
        "2. תיצור שם קוד בן 6 ספרות.\n"
        "3. שלח לי אותו כאן בצ'אט.\n"
        "אותו קוד עובד גם בוואטסאפ, הוא חד־פעמי ופג תוקף כעבור כמה דקות."
    ),
}
INVALID_CODE_TEXT = (
    "הקוד לא תקין או שפג תוקפו. אפשר ליצור קוד חדש בהגדרות האפליקציה "
    "(⚙️ ← חיבור לוואטסאפ)."
)
LINKED_TEXT = "החיבור בוצע ✅ מעכשיו ספר לי מה אכלת ואני ארשום לך ביומן."
ALREADY_LINKED_TEXT = "הצ'אט הזה כבר מחובר לחשבון. אפשר פשוט לספר לי מה אכלת 🙂"


# ---------------------------------------------------------------------------
# Codes
# ---------------------------------------------------------------------------


def extract_code(text: str | None) -> str | None:
    """The 6-digit code in a message, or None when the text is anything else.

    Both shapes count: the code on its own, and Telegram's deep-link form
    ``/start 123456``. Neither bypasses the checks in ``claim_code``.
    """
    raw = text or ""
    match = _CODE_RE.match(raw) or _START_CODE_RE.match(raw)
    return match.group(1) if match else None


def hash_link_code(code: str) -> str:
    """HMAC the code with JWT_SECRET so a database dump cannot reveal codes."""
    return hmac.new(
        settings.jwt_secret.encode("utf-8"), code.encode("utf-8"), hashlib.sha256
    ).hexdigest()


def guard_key(channel: Channel, external_id: str) -> str:
    """Rate-limit / dedupe key: the same digits mean a different person per channel."""
    return f"{channel.value}:{external_id}"


def mask_tail(value: str | None, visible: int = 4) -> str | None:
    """Show only the last digits of an identity ("••••7727")."""
    if not value:
        return None
    return f"••••{value[-visible:]}" if len(value) > visible else "••••"


def _as_utc(value: datetime.datetime | None) -> datetime.datetime | None:
    """SQLite returns naive datetimes; treat them as UTC."""
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=datetime.timezone.utc)
    return value.astimezone(datetime.timezone.utc)


def is_expired(value: datetime.datetime | None, now: datetime.datetime) -> bool:
    expires = _as_utc(value)
    return expires is None or expires <= now


# ---------------------------------------------------------------------------
# Identity <-> account
# ---------------------------------------------------------------------------


def linked_user(db: Session, channel: Channel, external_id: str) -> User | None:
    """The active account this identity is linked to, or None.

    This is the only place a chat identity becomes a user id; every tool call
    downstream runs scoped to it.
    """
    if channel is Channel.WHATSAPP:
        row = (
            db.query(WhatsAppLink)
            .filter(
                WhatsAppLink.phone == external_id,
                WhatsAppLink.verified_at.isnot(None),
            )
            .first()
        )
    else:
        row = (
            db.query(TelegramLink)
            .filter(
                TelegramLink.chat_id == external_id,
                TelegramLink.verified_at.isnot(None),
            )
            .first()
        )
    if row is None:
        return None

    user = db.query(User).filter(User.id == row.user_id).first()
    if user is None or not user.is_active:
        logger.info("%s message for an inactive/removed account; ignoring.", channel.value)
        return None
    return user


def claim_code(
    db: Session,
    channel: Channel,
    external_id: str,
    code: str,
    now: datetime.datetime | None = None,
) -> bool:
    """Bind ``external_id`` on ``channel`` to the account that owns ``code``.

    False means the code is unknown, expired, already used, or the identity or
    the account already belongs to another link. On success the code is cleared
    so it cannot be replayed on either transport.
    """
    now = now or datetime.datetime.now(datetime.timezone.utc)
    row = (
        db.query(WhatsAppLink)
        .filter(WhatsAppLink.link_code_hash == hash_link_code(code))
        .first()
    )
    if row is None or is_expired(row.code_expires_at, now):
        return False

    if channel is Channel.WHATSAPP:
        if row.phone:
            # The account already has a WhatsApp number; unlink it first.
            return False
        # One phone, one account: never let a code move a number that is linked.
        taken = (
            db.query(WhatsAppLink)
            .filter(WhatsAppLink.phone == external_id, WhatsAppLink.user_id != row.user_id)
            .first()
        )
        if taken is not None:
            return False
        row.phone = external_id
    else:
        existing = (
            db.query(TelegramLink).filter(TelegramLink.user_id == row.user_id).first()
        )
        if existing is not None and existing.chat_id:
            # The account already has a Telegram chat; unlink it first.
            return False
        taken = (
            db.query(TelegramLink)
            .filter(TelegramLink.chat_id == external_id, TelegramLink.user_id != row.user_id)
            .first()
        )
        if taken is not None:
            return False
        link = existing or TelegramLink(user_id=row.user_id)
        if existing is None:
            db.add(link)
        link.chat_id = external_id
        link.verified_at = now

    # The account row's verified_at tracks the WhatsApp side only; a Telegram
    # link must not make the app show "מחובר למספר …".
    if channel is Channel.WHATSAPP:
        row.verified_at = now
    row.link_code_hash = None
    row.code_expires_at = None
    row.code_created_at = None
    db.commit()
    logger.info("%s identity linked to user %s", channel.value, row.user_id)
    return True
