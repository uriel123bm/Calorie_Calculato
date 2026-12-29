# WhatsApp bot

Users can text what they eat to a WhatsApp bot and have it land in their own
food journal. The bot is part of the existing FastAPI backend (no separate
service): `POST /whatsapp/webhook` receives Meta's events and calls the same
service layer the app uses.

The same bot also runs on Telegram, which needs no Meta approval — see
[telegram-bot.md](telegram-bot.md). Everything below the transport is shared:
`services/chat_inbound.py` (dispatch), `services/chat_agent.py` (agent + tools),
`services/chat_link.py` (linking) and `services/chat_guard.py` (limits).

```
WhatsApp user ──▶ Meta Cloud API ──▶ POST /whatsapp/webhook  (this backend, Vercel)
                                        │
                                        ├─ X-Hub-Signature-256 check
                                        ├─ phone → user via whatsapp_links
                                        └─ agent loop (OpenAI) ──▶ tools ──▶ user_data buckets
                                                                        (tracker / history / water)
```

## Account linking (multi-tenant)

The bot serves every app user, each against their own data. A WhatsApp number
is only ever bound to one account, and one account to one number:

1. In the app: **⚙️ → חיבור לבוט → צור קוד**. `POST /whatsapp/link-code`
   returns a 6-digit code that is valid for `LINK_CODE_TTL_MINUTES` (default 10)
   and stored only as an HMAC of the code.
2. The user sends that code to the bot from WhatsApp (or Telegram — the code is
   transport-neutral, `services/chat_link.py`).
3. The bot links the sender's number to the account, replies once, and clears
   the code — a code works exactly once, on one transport.

Messages from an unlinked number get one short explanation of the linking flow
(once per hour per number) and touch no data. `DELETE /whatsapp/link` unlinks.
Telegram additionally offers a one-tap deep link with the code - see
[telegram-bot.md](telegram-bot.md).

## Tools the agent has

| Tool | What it does |
| --- | --- |
| `lookup_food` | Ranked candidates (up to 3) from the local Hebrew dataset first, Open Food Facts only when the catalog has nothing exact; per-100 g values plus the values for the given grams |
| `log_meal` | Appends one entry to today's tracker (rolls the day over and archives yesterday into `history`); the entry keeps the user's own words, the catalog product goes in `matched` |
| `today_totals` | Target, eaten with times, remaining, macro targets and what is left of each, water, vitamins |
| `week_summary` | The app's own weekly summary (`services/weekly_summary.py`) |
| `body_stats` | Weight now / start / goal, height, BMI, recent measurements and the trend |
| `workout_summary` | Last session with exercises, weights and reps; sessions in the last 7 days |
| `log_workout` | Records a dictated session into `workout_log` (sessions → exercises → sets) |
| `edit_entry` / `delete_entry` | Corrects or removes an entry already logged today |
| `add_water` | Adds water (default 180 ml = one cup) |
| `library` | The user's saved products and saved meals, with their values |

**Own data only.** A tool call always runs as the user resolved from the
sender's WhatsApp link; no tool accepts a user id, and `_run_tool` rejects any
argument that names an account. Nothing crosses accounts through the bot — the
coach area in the app stays the only place where data is shared, because there
the trainee grants it explicitly.

The agent never invents nutrition values, and the tools enforce it rather than
just asking the prompt to behave:

- **Matching** (`services/nutrition_lookup.py`): packaging words ("קופסת",
  "גביע", "פרוסה") are dropped and "אחוז" becomes "%" before matching, so
  "קופסת קוטג' 5 אחוז" resolves to the catalog's `קוטג׳ 5%` exactly. An exact
  hit on a name or alias is the only result marked `exact`.
- **Ambiguity is shown, not resolved**: anything that is not exact comes back as
  2-3 candidates with their calories for the portion, and the prompt forbids
  logging until the user picks one.
- **`log_meal` requires `source`**: `lookup` (numbers from a candidate in this
  conversation) or `user` (numbers the user gave). For `lookup`, the calories are
  checked against the last lookup, which is stored per user in the `bot_lookup`
  bucket with a 15-minute TTL, so a value the model made up is refused with
  `values_not_from_lookup` instead of reaching the journal.
- **The journal keeps his words**: the entry name is what he said
  (`said`, plus the portion), and the catalog product is kept alongside as
  `matched`.

The app's AI *estimator* is deliberately not wired in.

## Environment variables

| Variable | Required | Notes |
| --- | --- | --- |
| `WHATSAPP_VERIFY_TOKEN` | yes | Any random string; paste the same value into Meta's "Verify token" |
| `WHATSAPP_APP_SECRET` | yes | Meta app secret — HMAC key for `X-Hub-Signature-256`. Without it the webhook answers 503 rather than accepting unsigned payloads |
| `WHATSAPP_TOKEN` | yes | Permanent access token for the bot number |
| `WHATSAPP_PHONE_NUMBER_ID` | yes | The bot number's Cloud API phone number id |
| `WHATSAPP_GRAPH_VERSION` | no | Default `v21.0` |
| `WHATSAPP_RATE_LIMIT_PER_MINUTE` | no | Per-phone message cap, default 12 |
| `LINK_CODE_TTL_MINUTES` | no | Default 10, shared with Telegram |
| `CHAT_AGENT_MAX_ROUNDS` | no | Tool rounds per reply, default 4, shared |
| `OPENAI_API_KEY` | yes | Already set for the app's AI fallback; the agent loop reuses it |
| `OPENAI_MODEL` | no | Default `gpt-6-luna` |

Frontend (optional, Vercel): `VITE_WHATSAPP_NUMBER` — the bot's number in
international format (e.g. `972501234567`). When set, the linking sheet shows a
`wa.me` link with the code prefilled, and WhatsApp is listed next to Telegram.

## Meta setup

1. Create a Meta app → add the **WhatsApp** product → get a test or real number.
2. Callback URL: `https://<backend-host>/whatsapp/webhook` (live:
   `https://calorie-calculato.vercel.app/_/backend/whatsapp/webhook`), verify
   token: `WHATSAPP_VERIFY_TOKEN`.
3. Subscribe to the `messages` field.
4. Generate a permanent token (System user) and set `WHATSAPP_TOKEN` +
   `WHATSAPP_PHONE_NUMBER_ID` on Render.

## Local testing

```bash
cd backend
WHATSAPP_VERIFY_TOKEN=dev-token WHATSAPP_APP_SECRET=dev-secret \
  uvicorn app.main:app --reload

# handshake
curl "http://127.0.0.1:8000/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=dev-token&hub.challenge=42"

# a signed inbound text message
python - <<'PY'
import hashlib, hmac, json, subprocess
secret = b"dev-secret"
body = json.dumps({"object": "whatsapp_business_account", "entry": [{"changes": [{"value": {
    "messages": [{"from": "972500000000", "id": "wamid.TEST", "type": "text",
                  "text": {"body": "אכלתי תפוח"}}]}}]}]}).encode()
sig = "sha256=" + hmac.new(secret, body, hashlib.sha256).hexdigest()
subprocess.run(["curl", "-s", "-X", "POST", "http://127.0.0.1:8000/whatsapp/webhook",
                "-H", "Content-Type: application/json",
                "-H", f"X-Hub-Signature-256: {sig}", "--data-binary", body.decode()])
PY
```

Replies go out through the real Cloud API, so to test end to end use a Meta test
number and a real WhatsApp account. The unit tests replace the sender:

```bash
cd backend && pytest tests/test_whatsapp_webhook.py tests/test_whatsapp_store.py
```

## Decisions worth knowing

- **In-process rate limit and dedupe.** `services/chat_guard.py` keeps the
  per-identity window, the message-id dedupe and the wrong-code brake in memory.
  That matches the single Render instance; behind more than one instance the
  limits become per instance.
- **"Today" is Israel time** (`services/reminders.israel_now`), like the push
  reminders. A user travelling across timezones logs into the IL day.
- **Linking needs no new column on `users`.** The link lives in
  `whatsapp_links` (and `telegram_links` for Telegram); a user without a row
  simply has no access on that transport.
- **Background replies.** The webhook acks Meta immediately and answers in a
  background task, because Meta retries slow webhooks.
