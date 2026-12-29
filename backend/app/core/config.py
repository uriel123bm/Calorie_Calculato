"""Application configuration loaded from environment variables / .env."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv


DEFAULT_OPENAI_MODEL = "gpt-6-luna"

_BACKEND_ROOT = Path(__file__).resolve().parents[2]
load_dotenv(_BACKEND_ROOT / ".env")


@dataclass(frozen=True)
class Settings:
    openai_api_key: str
    openai_model: str
    cors_origins: list[str]
    data_dir: Path
    # JWT
    jwt_secret: str
    jwt_algorithm: str
    access_token_expire_minutes: int
    refresh_token_expire_days: int
    # Refresh-token cookie security (cross-origin needs Secure + SameSite=None)
    cookie_secure: bool
    cookie_samesite: str
    # Must prefix-match browser URL paths. Use "/" when API is mounted under /_/backend/* (Vercel).
    auth_cookie_path: str
    sentry_dsn: str
    sentry_environment: str
    sentry_traces_sample_rate: float
    # PostHog (optional) — same project as frontend VITE_POSTHOG_KEY
    posthog_api_key: str
    posthog_host: str
    # Web Push / VAPID (optional — push notifications off if unset)
    vapid_private_key: str
    vapid_public_key: str
    vapid_subject: str   # mailto: or https: used in VAPID claims
    # Cron endpoints secret — Vercel sends this in X-Cron-Secret header
    cron_secret: str
    # Chat bot, shared by every transport (optional — the webhooks refuse when unset)
    link_code_ttl_minutes: int     # how long a 6-digit linking code stays valid
    chat_agent_max_rounds: int     # tool rounds per reply
    # WhatsApp Cloud API transport
    whatsapp_verify_token: str     # GET handshake: hub.verify_token must equal this
    whatsapp_app_secret: str       # Meta app secret — HMAC key for X-Hub-Signature-256
    whatsapp_token: str            # permanent access token used to send replies
    whatsapp_phone_number_id: str  # the bot number's Cloud API phone number id
    whatsapp_graph_version: str    # Graph API version, e.g. v21.0
    whatsapp_rate_limit_per_minute: int
    # Telegram Bot API transport
    telegram_bot_token: str        # BotFather token used to send replies
    telegram_webhook_secret: str   # setWebhook secret_token — checked on every update
    telegram_api_base: str         # Bot API base; overridable for a local stub
    telegram_rate_limit_per_minute: int


def _parse_origins(raw: str) -> list[str]:
    return [origin.strip() for origin in raw.split(",") if origin.strip()]


def _parse_bool(raw: str, default: bool = False) -> bool:
    return raw.strip().lower() in {"1", "true", "yes", "on"} if raw else default


def _parse_samesite(raw: str) -> str:
    v = (raw or "").strip().lower()
    return v if v in {"lax", "strict", "none"} else "lax"


def _env_int(name: str, default: int, *, minimum: int | None = None, maximum: int | None = None) -> int:
    """Read an int env var, falling back to ``default`` when missing or invalid."""
    try:
        value = int((os.getenv(name) or "").strip() or default)
    except (TypeError, ValueError):
        value = default
    if minimum is not None:
        value = max(minimum, value)
    if maximum is not None:
        value = min(maximum, value)
    return value


def get_settings() -> Settings:
    # Generate a random fallback secret for dev; MUST be set in production via .env
    import secrets as _s
    default_secret = _s.token_hex(32)
    environment = (os.getenv("SENTRY_ENVIRONMENT", "development").strip() or "development").lower()
    jwt_secret_raw = os.getenv("JWT_SECRET", "").strip()
    if (bool(os.getenv("VERCEL")) or environment == "production") and not jwt_secret_raw:
        raise RuntimeError("JWT_SECRET is required in production environments.")
    default_cookie_secure = bool(os.getenv("VERCEL")) or environment == "production"
    is_production = bool(os.getenv("VERCEL")) or environment == "production"
    # Long-lived access tokens in production so PWA users stay signed in when cookies/DB refresh fails.
    default_access_minutes = "43200" if is_production else "120"
    return Settings(
        openai_api_key=os.getenv("OPENAI_API_KEY", "").strip(),
        openai_model=os.getenv("OPENAI_MODEL", DEFAULT_OPENAI_MODEL).strip() or DEFAULT_OPENAI_MODEL,
        cors_origins=_parse_origins(
            os.getenv(
                "CORS_ORIGINS",
                # The Vite dev server serves https (basic-ssl plugin).
                "https://localhost:5173,https://127.0.0.1:5173,"
                "http://localhost:5173,http://127.0.0.1:5173",
            )
        ),
        data_dir=_BACKEND_ROOT / "app" / "data",
        jwt_secret=jwt_secret_raw or default_secret,
        jwt_algorithm=os.getenv("JWT_ALGORITHM", "HS256").strip(),
        access_token_expire_minutes=int(
            os.getenv("ACCESS_TOKEN_EXPIRE_MINUTES", default_access_minutes)
        ),
        refresh_token_expire_days=int(os.getenv("REFRESH_TOKEN_EXPIRE_DAYS", "30")),
        cookie_secure=_parse_bool(os.getenv("COOKIE_SECURE", ""), default=default_cookie_secure),
        cookie_samesite=_parse_samesite(os.getenv("COOKIE_SAMESITE", "lax")),
        auth_cookie_path=(os.getenv("AUTH_COOKIE_PATH") or "/").strip() or "/",
        sentry_dsn=os.getenv("SENTRY_DSN", "").strip(),
        sentry_environment=environment,
        sentry_traces_sample_rate=float(os.getenv("SENTRY_TRACES_SAMPLE_RATE", "0.2")),
        posthog_api_key=os.getenv("POSTHOG_API_KEY", "").strip(),
        posthog_host=(
            os.getenv("POSTHOG_HOST", "").strip() or "https://eu.i.posthog.com"
        ),
        vapid_private_key=os.getenv("VAPID_PRIVATE_KEY", "").strip(),
        vapid_public_key=os.getenv("VAPID_PUBLIC_KEY", "").strip(),
        vapid_subject=(
            os.getenv("VAPID_SUBJECT", "").strip() or "mailto:admin@example.com"
        ),
        cron_secret=os.getenv("CRON_SECRET", "").strip(),
        whatsapp_verify_token=os.getenv("WHATSAPP_VERIFY_TOKEN", "").strip(),
        whatsapp_app_secret=os.getenv("WHATSAPP_APP_SECRET", "").strip(),
        whatsapp_token=os.getenv("WHATSAPP_TOKEN", "").strip(),
        whatsapp_phone_number_id=os.getenv("WHATSAPP_PHONE_NUMBER_ID", "").strip(),
        whatsapp_graph_version=os.getenv("WHATSAPP_GRAPH_VERSION", "v21.0").strip() or "v21.0",
        whatsapp_rate_limit_per_minute=_env_int("WHATSAPP_RATE_LIMIT_PER_MINUTE", 12, minimum=1),
        # Renamed when the bot became multi-transport; the old names still work.
        link_code_ttl_minutes=_env_int(
            "LINK_CODE_TTL_MINUTES", _env_int("WHATSAPP_LINK_CODE_TTL_MINUTES", 10), minimum=1
        ),
        chat_agent_max_rounds=_env_int(
            "CHAT_AGENT_MAX_ROUNDS",
            _env_int("WHATSAPP_AGENT_MAX_ROUNDS", 4),
            minimum=1,
            maximum=8,
        ),
        telegram_bot_token=os.getenv("TELEGRAM_BOT_TOKEN", "").strip(),
        telegram_webhook_secret=os.getenv("TELEGRAM_WEBHOOK_SECRET", "").strip(),
        telegram_api_base=(
            os.getenv("TELEGRAM_API_BASE", "").strip() or "https://api.telegram.org"
        ),
        telegram_rate_limit_per_minute=_env_int("TELEGRAM_RATE_LIMIT_PER_MINUTE", 12, minimum=1),
    )


settings = get_settings()
