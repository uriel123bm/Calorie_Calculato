# מחשבון קלוריות ומעקב תזונה יומי

A Hebrew/RTL nutrition app: a **daily calorie tracker** with a personal plan,
plus a **recipe calorie calculator**. Users sign in, track meals, water,
steps and vitamins through the day, and can analyze any recipe by entering
ingredient name + quantity + unit — the system **automatically detects**
nutrition values per 100 g and calculates totals for the whole recipe, per
100 g, and per serving.

- **Frontend**: React 18 + TypeScript + Vite (RTL Hebrew, Heebo font), PWA
  with auto-update prompt, dark mode.
- **Backend**: FastAPI (Python).
- **Auth**: JWT access token + httpOnly refresh cookie; user data in SQLite
  (local) or Postgres when `DATABASE_URL` is set (`app/db/database.py`).

## Features

- **Daily tracker** — calories, protein/carbs/fat against a daily target,
  water, steps and vitamins (`DailyTracker.tsx`).
- **Personal plan** — Mifflin-St Jeor BMR/TDEE questionnaire that sets the
  daily calorie target and protein range (`utils/tdeeCalculator.ts`).
- **Coach** — coach/trainee profiles and invitations
  (`api/routes/coach.py`).
- **Journal & progress** — per-day meal journal and progress pages.
- **Personal products** — save packaged products, barcode scanning
  (`@zxing/browser`), Open Food Facts lookup.
- **Recipe calculator** — multi-ingredient recipes with per-100 g and
  per-serving breakdowns, save/reload recipes, PDF export.
- **Sync** — server-side sync of user data across devices
  (`api/routes/sync.py`), plus web-push notifications (`api/routes/push.py`).

## Auto-detection strategy

Resolution order in `backend/app/services/nutrition_lookup.py`:

1. **Local Hebrew dataset** (`backend/app/data/hebrew_ingredients.json`,
   ~200 common Israeli kitchen ingredients plus ~300 Israeli packaged products imported from Open Food Facts) — confidence 0.85–0.95.
2. **Open Food Facts** public search API — confidence 0.7.
3. **AI fallback** via OpenAI (default `gpt-6-luna`, JSON mode; configurable with `OPENAI_MODEL`) — confidence 0.5.

If `OPENAI_API_KEY` is missing the AI tier returns zeros with confidence 0
(it never crashes), so the app stays usable even without a key as long as
the ingredient is found in steps 1 or 2.

**AI model migration:** An explicit deployment-level `OPENAI_MODEL` overrides
the default. For a migration, first configure `OPENAI_MODEL=gpt-6-luna` and a
separate test API key in the isolated Preview environment (never copy Production
secrets or connect Preview to the Production database). Run a small set of
Hebrew ingredient requests, including both-catalog misses, and verify plausible
per-100-gram JSON, confirmation before adding uncertain estimates, and latency
under the existing 15-second provider timeout. Verify local and Open Food Facts
hits still bypass AI. The mocked backend tests exercise request serialization
and fallback behavior without calling a paid provider. Only update Production's
model configuration and deploy the reviewed commit after the Preview checks
have passed. An explicit legacy override is intentionally preserved until that
decision.

Results pass through sanity checks (`services/nutrition_sanity.py`) and
per-product analytics (`services/product_analytics.py`).

## Project layout

```
Calorie_Calculator/
├── backend/                           FastAPI service
│   ├── app/
│   │   ├── main.py                    App factory + CORS
│   │   ├── api/routes/
│   │   │   ├── auth.py                Sign-up / sign-in / refresh
│   │   │   ├── ingredients.py         POST /ingredients/analyze
│   │   │   ├── recipes.py             POST /recipe/calculate
│   │   │   ├── coach.py               Coach/trainee profiles + invitations
│   │   │   ├── sync.py                Cross-device user-data sync
│   │   │   └── push.py                Web-push subscriptions
│   │   ├── db/                        SQLAlchemy models + engine
│   │   ├── models/                    Pydantic request/response schemas
│   │   ├── services/
│   │   │   ├── unit_converter.py      Hebrew unit → grams (density-aware)
│   │   │   ├── densities.py           Per-ingredient density lookup
│   │   │   ├── nutrition_lookup.py    local JSON + Open Food Facts
│   │   │   ├── nutrition_sanity.py    Plausibility checks
│   │   │   ├── product_analytics.py   Per-product stats
│   │   │   ├── ai_fallback.py         OpenAI-powered estimator
│   │   │   └── calculator.py          for_quantity / sum / per_100g / per_serving
│   │   ├── data/
│   │   │   ├── hebrew_ingredients.json
│   │   │   └── ingredient_densities.json
│   │   └── core/config.py             Settings from .env
│   ├── tests/                         Pytest suite (API + services)
│   ├── requirements.txt
│   └── .env.example
└── frontend/                          Vite + React + TS
    └── src/
        ├── App.tsx
        ├── components/                DailyTracker, MealsSection, JournalPage,
        │                              ProgressPage, PersonalPlan*, MyProductsSection,
        │                              IngredientTable, RecipeSummary, PdfExportButton, ...
        ├── hooks/                     useDailyTracker, useCoach, usePersonalPlan,
        │                              useWaterTracker, useVitamins, usePushNotifications, ...
        ├── services/                  api.ts (axios), sync.ts, coachApi.ts, openFoodFacts.ts
        ├── utils/                     nutritionMath, tdeeCalculator, goalTips, pdf.ts, ...
        └── styles/                    RTL, calculator-style layout
```

## Setup

### Backend

Requires Python 3.11+ (tested on 3.12).

```bash
cd backend
python -m venv .venv
# Windows
.venv\Scripts\activate
# macOS / Linux
source .venv/bin/activate

pip install -r requirements.txt
copy .env.example .env       # Windows
# cp .env.example .env       # macOS / Linux
# Edit .env and set OPENAI_API_KEY (optional but recommended)

uvicorn app.main:app --reload
# → http://localhost:8000  (Swagger UI at /docs)
```

### Frontend

Requires Node 18+.

```bash
cd frontend
npm install
npm run dev
# → https://localhost:5173 (self-signed certificate)
```

Or run both together from the repo root:

```bash
npm install
npm run dev        # API + Vite in parallel (concurrently)
```

The Vite dev server proxies `/ingredients/*` and `/recipe/*` to
`http://localhost:8000`.

For production (or to point at a different backend) set
`VITE_API_BASE=https://your-api.example.com` before `npm run build`.

## Testing and CI

- Backend: Pytest suite in `backend/tests/` (API routes, auth, coach, sync,
  calculator/unit-converter edge cases, nutrition lookup, density).
- Frontend: Vitest + Testing Library across `frontend/src/**` (components,
  hooks, services and utils).
- GitHub Actions CI runs on pushes/PRs to `main` and fails if build/tests
  fail. The frontend job also runs `npm audit --omit=dev`.

Useful root scripts:

```bash
npm run test           # frontend + backend
npm run test:frontend
npm run test:backend
npm run verify:prod
```

`verify:prod` checks that the production deployment serves expected CSS markers
for critical UI updates.

## PWA update behavior

The app uses `vite-plugin-pwa` with `autoUpdate` and shows an in-app prompt
when a new service-worker version is ready. Users can click "עדכן עכשיו" to
refresh into the newest build, reducing stale-cache incidents after deployments.

### DevTools console noise (harmless “message channel closed”)

If you see:

`A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received`

it is **almost always** from a **Chrome extension** (password manager, ad blocker, grammar tools, etc.) talking to the page over `chrome.runtime.sendMessage` — **not** from this repo’s code (there is no `runtime.onMessage` / `postMessage` bridge in the app). Try an **Incognito** window with extensions disabled, or another browser, to confirm. It does not mean the API or PWA is misconfigured.

## Production deploy flow

**Production on Vercel deploys only when you push a version tag** (see `.github/workflows/deploy-vercel.yml`).  
A plain `git push` to `main` runs CI tests but does **not** update what users see.

1. Merge to `main` and bump `frontend/package.json` version if needed.
2. Tag and push (example for 3.5.0):

```bash
git tag v3.5.0
git push origin main
git push origin v3.5.0
```

3. Wait for the **Vercel Production Deploy** GitHub Action to finish (`READY` in Vercel).
4. Run:

```bash
npm run verify:prod
```

5. If verification passes, do a hard refresh in browser (`Ctrl+F5`) and check
the home tracker plus manual-add flow.

### Vercel environment variables (Production)

Set these in **Project → Settings → Environment Variables** for **Production**
(after changing env vars, redeploy the latest deployment).

| Variable | Required | Example / note |
|----------|----------|----------------|
| `JWT_SECRET` | Yes | Long random string (`python scripts/generate_jwt_secret.py`). Stable across deploys. |
| `COOKIE_SECURE` | Yes | `true` (HTTPS). |
| `COOKIE_SAMESITE` | Yes | `lax` (same site as the app). |
| `CORS_ORIGINS` | Recommended | Your site origin, e.g. `https://calorie-calculato.vercel.app` (comma-separate multiple). |
| `DATABASE_URL` | **Required** | PostgreSQL URL from Neon, Supabase, Railway, etc. Without it, refresh sessions do not persist on serverless. |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | Optional | Defaults to **43200** (~30 days) in production, **120** in dev. |
| `OPENAI_API_KEY` | Optional | Enables AI nutrition fallback when local + Open Food Facts miss. |
| `AUTH_COOKIE_PATH` | Optional | Default `/` in code; only override if your API path layout differs. |

The frontend build uses [`frontend/.env.production`](frontend/.env.production) (`VITE_API_BASE=/_/backend`) so the browser calls the API under the same host. Do not commit secrets; only non-secret build vars belong in tracked `.env.*` files.

**Manual steps after configuring env:** Redeploy, then in the browser use **Ctrl+F5** and sign in again so cookies/tokens match the new settings.

### Provision Postgres for production

Create a Postgres instance (e.g. [Neon](https://neon.tech) or Supabase), copy the connection string into `DATABASE_URL` for the Vercel **backend** runtime, redeploy. Local development can keep `DATABASE_URL` empty (SQLite).

## Observability (Sentry)

Sentry is environment-gated:

- Frontend: set `VITE_SENTRY_DSN` (+ optional env/sample-rate vars).
- Backend: set `SENTRY_DSN` (+ optional env/sample-rate vars).

When DSN is missing, Sentry is disabled automatically.

## API

The full interactive API reference lives at `/docs` on a running backend
(Swagger UI). The two core nutrition endpoints:

### `POST /ingredients/analyze`

Request:

```json
{ "ingredient_name": "פתיבר", "quantity": 475, "unit": "גרם" }
```

Response:

```json
{
  "ingredient_name": "פתיבר",
  "nutrition_per_100g": { "calories": 430, "protein": 7, "carbohydrates": 75, "sugar": 22, "fat": 12, "sodium": 380 },
  "nutrition_for_quantity": { "calories": 2042.5, "protein": 33.25, ... },
  "quantity_in_grams": 475,
  "confidence": 0.95,
  "source": "local",
  "matched_name": "פתיבר"
}
```

### `POST /recipe/calculate`

Returns `total`, `per_100g`, `per_serving`, and a per-ingredient
`breakdown`. The frontend sends the (possibly user-edited) per-100 g
values so manual corrections in the UI are honored.

## Supported units

`גרם`, `קילוגרם`, `מ"ל`, `ליטר`, `כף` (15 mL), `כפית` (5 mL), `כוס` (240 mL),
`יחידה` (per-ingredient weight from the dataset, default 100 g).

Volume-based units (`מ"ל`, `ליטר`, `כף`, `כפית`, `כוס`) are converted through
their millilitre equivalent and multiplied by the ingredient's density
(`data/ingredient_densities.json`) when one is known — e.g. a cup of flour
counts ≈125 g, not 240 g. Without a known density they keep the water-like
assumption of ~1 g/mL. All units are internally converted to grams before
nutrition calculation:

```
nutrition_for_quantity = nutrition_per_100g × quantity_in_grams ÷ 100
```

## PDF export

The "ייצוא ל-PDF" button rasterizes the recipe section with
`html2canvas` and embeds the image into a multi-page A4 PDF via `jsPDF`.
This sidesteps Hebrew/RTL font-embedding issues in jsPDF and produces a
PDF that matches the on-screen layout exactly (recipe name, ingredient
list, nutrition table, per-100 g and per-serving values).

## Future-ready architecture

- `nutrition_lookup.lookup()` is a single async entry point — a database
  source can be slotted in front of the JSON file without changing the
  routes.
- `models/recipe.py` is shaped for persistence (just add `id`,
  `created_at` later).
- Routes are stateless; an auth dependency can be added later via
  `Depends(...)` without restructuring.
