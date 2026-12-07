// Nightly health check for the live site. Exits non-zero (and the GitHub
// Actions run fails, which emails the repo owner) when something is broken.
//
//   node scripts/live-check.mjs            -> checks production
//   VERIFY_URL=https://x node scripts/live-check.mjs
import { pathToFileURL } from "node:url";

const DEFAULT_URL = "https://calorie-calculato.vercel.app";

async function getText(fetchImpl, url) {
  const res = await fetchImpl(url);
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status}`);
  return res.text();
}

export async function runChecks(baseUrl = DEFAULT_URL, fetchImpl = fetch) {
  const base = baseUrl.replace(/\/$/, "");
  const results = [];
  const check = async (name, fn) => {
    try {
      await fn();
      results.push({ name, ok: true });
    } catch (err) {
      results.push({ name, ok: false, error: err.message });
    }
  };

  await check("homepage serves the app shell", async () => {
    const html = await getText(fetchImpl, `${base}/`);
    if (!/<div id="root"/.test(html)) throw new Error("root element missing");
    if (!/\/assets\/index-[^"]+\.js/.test(html)) throw new Error("JS bundle link missing");
  });

  await check("backend health", async () => {
    const body = JSON.parse(await getText(fetchImpl, `${base}/_/backend/health`));
    if (body.status !== "ok") throw new Error(`unexpected health body: ${JSON.stringify(body)}`);
  });

  await check("ingredient lookup (egg = 125 kcal/100g)", async () => {
    const res = await fetchImpl(`${base}/_/backend/ingredients/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ingredient_name: "ביצה", quantity: 100, unit: "גרם" }),
    });
    if (!res.ok) throw new Error(`analyze -> ${res.status}`);
    const data = await res.json();
    const kcal = data?.nutrition_per_100g?.calories;
    if (kcal !== 125) throw new Error(`expected 125 kcal per 100g, got ${kcal}`);
  });

  await check("login endpoint rejects bad credentials (401)", async () => {
    const res = await fetchImpl(`${base}/_/backend/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "nightly-check-nobody@example.com", password: "wrong-password-0" }),
    });
    if (res.status !== 401) throw new Error(`expected 401 for bad credentials, got ${res.status}`);
  });

  return results;
}

async function main() {
  const results = await runChecks(process.env.VERIFY_URL || DEFAULT_URL);
  for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.ok ? "" : ` (${r.error})`}`);
  if (results.some((r) => !r.ok)) process.exit(1);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
