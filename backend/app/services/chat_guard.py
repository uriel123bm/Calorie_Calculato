"""In-process guards for the chat webhooks: rate limit, dedupe, code attempts.

Shared by every transport. Callers pass a namespaced identity
(``chat_link.guard_key``) so a phone and a Telegram chat with the same digits
never share a window.

WhatsApp retries a webhook when it does not get a 2xx quickly, and Telegram
re-sends an update that was not acknowledged, so a message id can arrive twice;
it can also be replayed by an attacker. Nothing here touches the database — the
state is per process, which matches how the backend is deployed (one Render
instance). A restart only clears the windows.
"""
from __future__ import annotations

import threading
import time
from collections import OrderedDict, deque

_LOCK = threading.Lock()

# identity -> timestamps of recent messages
_MESSAGE_TIMES: dict[str, deque[float]] = {}
# message id -> time first seen (bounded)
_SEEN_IDS: "OrderedDict[str, float]" = OrderedDict()
_MAX_SEEN_IDS = 500
_SEEN_TTL_SECONDS = 600
# timestamps of wrong link-code attempts across every transport
_FAILED_CODE_TIMES: deque[float] = deque()
# identity -> time we last sent the "how to link" instructions
_LINK_HELP_SENT: dict[str, float] = {}

WINDOW_SECONDS = 60
# A wrong 6-digit code is the only way to guess a link, so cap attempts globally.
MAX_CODE_ATTEMPTS_PER_WINDOW = 20


def reset() -> None:
    """Clear all guard state (tests)."""
    with _LOCK:
        _MESSAGE_TIMES.clear()
        _SEEN_IDS.clear()
        _FAILED_CODE_TIMES.clear()
        _LINK_HELP_SENT.clear()


def _prune(now: float) -> None:
    window_start = now - WINDOW_SECONDS
    for identity in [
        key for key, times in _MESSAGE_TIMES.items() if not times or times[-1] < window_start
    ]:
        _MESSAGE_TIMES.pop(identity, None)
    while _SEEN_IDS:
        oldest_id, seen_at = next(iter(_SEEN_IDS.items()))
        if now - seen_at <= _SEEN_TTL_SECONDS and len(_SEEN_IDS) <= _MAX_SEEN_IDS:
            break
        _SEEN_IDS.popitem(last=False)
    while _FAILED_CODE_TIMES and _FAILED_CODE_TIMES[0] < window_start:
        _FAILED_CODE_TIMES.popleft()
    for identity in [key for key, sent_at in _LINK_HELP_SENT.items() if sent_at < window_start]:
        _LINK_HELP_SENT.pop(identity, None)


def allow_message(identity: str, limit_per_minute: int, now: float | None = None) -> bool:
    """Record one inbound message; False when this identity is over its limit."""
    now = time.time() if now is None else now
    with _LOCK:
        _prune(now)
        times = _MESSAGE_TIMES.setdefault(identity, deque())
        window_start = now - WINDOW_SECONDS
        while times and times[0] < window_start:
            times.popleft()
        if len(times) >= limit_per_minute:
            return False
        times.append(now)
        return True


def is_duplicate_message(message_id: str | None, now: float | None = None) -> bool:
    """True when this provider message id was already handled."""
    if not message_id:
        return False
    now = time.time() if now is None else now
    with _LOCK:
        _prune(now)
        if message_id in _SEEN_IDS:
            return True
        _SEEN_IDS[message_id] = now
        return False


def allow_code_attempt(now: float | None = None) -> bool:
    """Global brake on wrong link-code guesses."""
    now = time.time() if now is None else now
    with _LOCK:
        _prune(now)
        if len(_FAILED_CODE_TIMES) >= MAX_CODE_ATTEMPTS_PER_WINDOW:
            return False
        _FAILED_CODE_TIMES.append(now)
        return True


def allow_link_help(identity: str, window_seconds: int = 3600, now: float | None = None) -> bool:
    """True at most once per window per identity — the bot explains linking once."""
    now = time.time() if now is None else now
    with _LOCK:
        last = _LINK_HELP_SENT.get(identity)
        if last is not None and now - last < window_seconds:
            return False
        _LINK_HELP_SENT[identity] = now
        return True
