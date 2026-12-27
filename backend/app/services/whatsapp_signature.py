"""Verification of Meta's ``X-Hub-Signature-256`` webhook header.

Meta signs the *raw* request body with the app secret:

    sha256=<hex hmac_sha256(app_secret, raw_body)>

The body must be verified before it is parsed, because a JSON re-serialisation
of the same payload does not produce the same bytes and would always fail.
"""
from __future__ import annotations

import hashlib
import hmac

SIGNATURE_HEADER = "X-Hub-Signature-256"
_PREFIX = "sha256="


def compute_signature(raw_body: bytes, app_secret: str) -> str:
    """Return the header value Meta would send for this body (``sha256=<hex>``)."""
    digest = hmac.new(app_secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    return f"{_PREFIX}{digest}"


def verify_signature(raw_body: bytes, header_value: str | None, app_secret: str) -> bool:
    """Constant-time check of the signature header against the raw body.

    Returns ``False`` — never raises — for a missing secret, a missing or
    malformed header, or any mismatch, so callers can answer 403 uniformly.
    """
    if not app_secret or not header_value:
        return False
    header_value = header_value.strip()
    if not header_value.lower().startswith(_PREFIX):
        return False
    provided = header_value[len(_PREFIX):].strip()
    if not provided:
        return False
    expected = compute_signature(raw_body, app_secret)[len(_PREFIX):]
    return hmac.compare_digest(provided.lower(), expected)
