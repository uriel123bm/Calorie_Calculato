#!/usr/bin/env python3
"""Register (or inspect) the Telegram webhook for the calorie-app bot.

The bot needs a public HTTPS URL. Run this after the backend that serves
``POST /telegram/webhook`` is deployed, with the bot token and the webhook
secret the backend has:

    TELEGRAM_BOT_TOKEN=... TELEGRAM_WEBHOOK_SECRET=... \
      python scripts/set_telegram_webhook.py \
        --url https://calorie-calculato.vercel.app/_/backend/telegram/webhook

    # what Telegram currently has for this bot
    TELEGRAM_BOT_TOKEN=... python scripts/set_telegram_webhook.py --info

    # remove it
    TELEGRAM_BOT_TOKEN=... python scripts/set_telegram_webhook.py --delete

``--url`` and ``--secret`` override the environment variables. The token is
never printed; only the bot's username comes back from ``getMe``.
"""
from __future__ import annotations

import argparse
import os
import sys

import httpx

API_BASE = os.getenv("TELEGRAM_API_BASE", "").strip() or "https://api.telegram.org"


def _api(token: str, method: str, payload: dict | None = None) -> dict:
    url = f"{API_BASE.rstrip('/')}/bot{token}/{method}"
    response = httpx.post(url, json=payload or {}, timeout=20.0)
    data = response.json() if response.content else {}
    if response.status_code >= 400 or not data.get("ok"):
        # The description never contains the token.
        raise SystemExit(f"{method} failed ({response.status_code}): {data.get('description', '')}")
    return data


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", help="public HTTPS URL of POST /telegram/webhook")
    parser.add_argument("--secret", help="TELEGRAM_WEBHOOK_SECRET the backend expects")
    parser.add_argument("--info", action="store_true", help="show getWebhookInfo")
    parser.add_argument("--delete", action="store_true", help="remove the webhook")
    args = parser.parse_args(argv)

    token = os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
    if not token:
        print("TELEGRAM_BOT_TOKEN is not set.", file=sys.stderr)
        return 2

    me = _api(token, "getMe")["result"]
    print(f"bot: @{me.get('username')} ({me.get('first_name', '')})")

    if args.delete:
        _api(token, "deleteWebhook", {"drop_pending_updates": False})
        print("webhook deleted")
        return 0

    if args.info or not args.url:
        info = _api(token, "getWebhookInfo")["result"]
        print(f"url: {info.get('url') or '(none)'}")
        print(f"pending updates: {info.get('pending_update_count', 0)}")
        if info.get("last_error_message"):
            print(f"last error: {info['last_error_message']}")
        if not args.url:
            print("\nPass --url to register the webhook.", file=sys.stderr)
            return 1
        return 0

    secret = (args.secret or os.getenv("TELEGRAM_WEBHOOK_SECRET", "")).strip()
    if not secret:
        print("TELEGRAM_WEBHOOK_SECRET is not set (or pass --secret).", file=sys.stderr)
        return 2

    _api(
        token,
        "setWebhook",
        {
            "url": args.url,
            "secret_token": secret,
            "allowed_updates": ["message"],
            "drop_pending_updates": True,
        },
    )
    print(f"webhook set to {args.url}")
    print("send the bot a message on Telegram to test it")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
