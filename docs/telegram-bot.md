# Telegram bot

The same food bot, on Telegram instead of WhatsApp. Telegram needs no Meta
approval: you create a bot with @BotFather, set a token, and register a webhook.

The transport is thin on purpose. Everything that decides *what* happens to a
message — resolving the sender to an account, the linking flow, the agent loop,
the tools — is shared with the WhatsApp transport, so the two cannot drift:

```
Telegram user ──▶ Bot API ──▶ POST /telegram/webhook  (this backend, Render)
                                 │
                                 ├─ X-Telegram-Bot-Api-Secret-Token check
                                 ├─ chat id → user via telegram_links
                                 └─ services/chat_inbound.py ──▶ services/chat_agent.py
                                                                   (same tools as WhatsApp)
```

| Layer | WhatsApp | Telegram | Shared |
| --- | --- | --- | --- |
| Router | `api/routes/whatsapp.py` | `api/routes/telegram.py` | — |
| Request check | Meta HMAC signature | secret token header | — |
| Sender | `services/whatsapp_client.py` | `services/telegram_client.py` | — |
| Link identity | `whatsapp_links.phone` | `telegram_links.chat_id` | `services/chat_link.py` |
| Dispatch | — | — | `services/chat_inbound.py` |
| Agent + tools | — | — | `services/chat_agent.py` |
| Rate limit / dedupe | — | — | `services/chat_guard.py` |

## Account linking

One code belongs to the account, not to a transport:

1. In the app: **⚙️ → חיבור לבוט → צור קוד** (`POST /whatsapp/link-code`).
   The sheet lists the channels the backend serves (Telegram, and WhatsApp once
   its env vars are set) and the code is transport-neutral.
2. Send that code to the bot on Telegram (or WhatsApp — whichever you message first).
3. The first transport to receive a live code binds its identity and clears the
   code, so a code works exactly once, on one channel.

In the sheet, **פתח את טלגרם עם הקוד** opens `https://t.me/<bot>?start=<code>`.
Telegram delivers that to the webhook as `/start <code>`, which
`chat_link.extract_code` reads exactly like a bare code, so the one-tap path goes
through the same single-use and expiry checks - there is no shortcut around them.
The bot's username comes from `VITE_TELEGRAM_BOT_USERNAME`, defaulting to
`calorie_uriel_bot`. WhatsApp keeps the copy-paste path: it has no deep link.

A Telegram chat with no link gets one short explanation of the linking flow
(once per hour per chat) and touches no data. `DELETE /telegram/link` unlinks;
`GET /telegram/link` reports the current state for the signed-in app user.

Only **private** chats are handled: a group has no single account behind it.
Messages from other bots are ignored too.

## Environment variables

| Variable | Required | Notes |
| --- | --- | --- |
| `TELEGRAM_BOT_TOKEN` | yes | From @BotFather. The webhook answers 503 while it (or the secret) is missing |
| `TELEGRAM_WEBHOOK_SECRET` | yes | Random string, `A-Z a-z 0-9 _ -`. Passed to `setWebhook` as `secret_token`; every update must echo it in `X-Telegram-Bot-Api-Secret-Token` |
| `TELEGRAM_API_BASE` | no | Default `https://api.telegram.org` |
| `TELEGRAM_RATE_LIMIT_PER_MINUTE` | no | Per-chat message cap, default 12 |
| `LINK_CODE_TTL_MINUTES` | no | Code lifetime, default 10 (shared with WhatsApp) |
| `CHAT_AGENT_MAX_ROUNDS` | no | Tool rounds per reply, default 4 (shared) |
| `OPENAI_API_KEY` | yes | Already set for the app; the agent loop reuses it |
| `VITE_TELEGRAM_BOT_USERNAME` | no | Frontend (Vercel): the bot's `@username`, e.g. `calorie_uriel_bot`. When set, the linking sheet links straight to the bot |

## BotFather setup

1. Open @BotFather on Telegram → `/newbot` → name it (display name) and pick a
   username ending in `bot` (e.g. `uriel_calorie_bot`). Keep the token it prints.
2. `/setcommands` is optional — the bot has no slash commands; it reads plain
   Hebrew text.
3. `/setprivacy` matters only for groups; the bot ignores groups anyway.

## Webhook registration

The webhook URL is the backend host plus `/telegram/webhook`. This app's FastAPI
backend is mounted by Vercel under `/_/backend` (`vercel.json`), so the live URL is:

```
https://calorie-calculato.vercel.app/_/backend/telegram/webhook
```

Vercel deploys production on a version tag (the **Release** workflow), not on a
merge to `main` - so the code above is only live after a release.

Register it **after** the deploy that contains this code, otherwise Telegram
posts updates to a 404 and marks the webhook as failing:

```bash
cd backend
TELEGRAM_BOT_TOKEN=... TELEGRAM_WEBHOOK_SECRET=... \
  python scripts/set_telegram_webhook.py \
    --url https://calorie-calculato.vercel.app/_/backend/telegram/webhook

# check what Telegram has
TELEGRAM_BOT_TOKEN=... python scripts/set_telegram_webhook.py --info
```

By hand, the same call is:

```bash
curl -s "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/setWebhook" \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://calorie-calculato.vercel.app/_/backend/telegram/webhook",
       "secret_token":"'"$TELEGRAM_WEBHOOK_SECRET"'",
       "allowed_updates":["message"]}'
```

`TELEGRAM_WEBHOOK_SECRET` must be the **same** value in Render and in the
`setWebhook` call, or every update is rejected with 403.

## Local testing

```bash
cd backend
TELEGRAM_WEBHOOK_SECRET=dev-secret TELEGRAM_BOT_TOKEN=dev-token \
  uvicorn app.main:app --reload

# an inbound private text message (this is what Telegram sends)
curl -s -X POST http://127.0.0.1:8000/telegram/webhook \
  -H 'Content-Type: application/json' \
  -H 'X-Telegram-Bot-Api-Secret-Token: dev-secret' \
  -d '{"update_id":1,"message":{"message_id":1,"from":{"id":111,"is_bot":false},
       "chat":{"id":111,"type":"private"},"date":1766000000,"text":"אכלתי תפוח"}}'
```

Without a real token the reply send fails (logged, the webhook still answers
200), so for a full end-to-end run use the real bot token and a real Telegram
chat. The unit tests replace the sender:

```bash
cd backend && pytest tests/test_telegram_webhook.py
```

## Decisions worth knowing

- **No migration on the tables already in production.** The identity table
  `telegram_links` is created by `init_db()` (`Base.metadata.create_all`) on
  startup, so deploying this code needs no Alembic step. The 6-digit code stays
  on the account's existing `whatsapp_links` row.
- **Dedupe on `update_id`.** Telegram re-sends an update that was not
  acknowledged, so the same update is processed once, keyed per transport in
  `chat_guard`.
- **Fast ack, background reply.** Telegram gets its 200 immediately; the agent
  runs in a background task, like the WhatsApp webhook.
- **Same "today" (Israel time) and the same tools** as the WhatsApp bot — see
  `docs/whatsapp-bot.md` for the tool table and the no-invented-values rule.
