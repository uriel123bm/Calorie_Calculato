import test from "node:test";
import assert from "node:assert/strict";
import { runChecks } from "./live-check.mjs";

const html = '<html><div id="root"></div><script src="/assets/index-abc.js"></script></html>';

function makeFetch(overrides = {}) {
  return async (url, init = {}) => {
    const path = url.replace("https://x.test", "");
    if (overrides[path]) return overrides[path](init);
    if (path === "/") return new Response(html, { status: 200 });
    if (path === "/_/backend/health") return new Response(JSON.stringify({ status: "ok" }), { status: 200 });
    if (path === "/_/backend/ingredients/analyze")
      return new Response(JSON.stringify({ nutrition_per_100g: { calories: 125 } }), { status: 200 });
    if (path === "/_/backend/auth/login") return new Response("{}", { status: 401 });
    return new Response("nope", { status: 404 });
  };
}

test("all checks pass on a healthy site", async () => {
  const results = await runChecks("https://x.test/", makeFetch());
  assert.equal(results.length, 4);
  assert.ok(results.every((r) => r.ok), JSON.stringify(results));
});

test("fails when the lookup returns wrong calories", async () => {
  const f = makeFetch({
    "/_/backend/ingredients/analyze": async () =>
      new Response(JSON.stringify({ nutrition_per_100g: { calories: 999 } }), { status: 200 }),
  });
  const results = await runChecks("https://x.test", f);
  assert.equal(results.filter((r) => !r.ok).length, 1);
  assert.match(results.find((r) => !r.ok).error, /125/);
});

test("fails when the backend is down", async () => {
  const f = makeFetch({ "/_/backend/health": async () => new Response("err", { status: 503 }) });
  const results = await runChecks("https://x.test", f);
  assert.equal(results.find((r) => r.name === "backend health").ok, false);
});

test("fails when login returns a server error", async () => {
  const f = makeFetch({ "/_/backend/auth/login": async () => new Response("boom", { status: 500 }) });
  const results = await runChecks("https://x.test", f);
  assert.equal(results.find((r) => r.name.startsWith("login")).ok, false);
});

test("a thrown network error is reported, not crashed", async () => {
  const f = async () => {
    throw new Error("network down");
  };
  const results = await runChecks("https://x.test", f);
  assert.ok(results.every((r) => !r.ok));
});
