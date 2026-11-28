// Checks installTack against a fake Cloudflare API and a stubbed fetch. Run with plain node:
//
//   node scripts/test-install.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { installTack } = require("./install.cjs");

const ACCOUNT = "acc123";
const BASE = `/accounts/${ACCOUNT}/workers`;
const APP_URL = "https://tack.sky.workers.dev";
const RELEASE = "https://github.com/owner/tack/releases/latest/download";

/** A fake Cloudflare API. Records every call with its parsed body. */
function fakeCloudflare({ existingScripts = [] } = {}) {
  const calls = [];
  const request = async (method, path, body) => {
    const call = { method, path };
    if (body instanceof FormData) {
      call.metadata = JSON.parse(await body.get("metadata").text());
      call.code = await body.get(call.metadata.main_module).text();
    } else if (body !== undefined) call.json = body;
    calls.push(call);
    if (path === `${BASE}/subdomain`) return { success: true, result: { subdomain: "sky" } };
    if (path === `${BASE}/scripts` && method === "GET") return { success: true, result: existingScripts.map((id) => ({ id })) };
    return { success: true, result: {} };
  };
  return { calls, request };
}

/** Replaces global fetch. `routes` maps "METHOD url" to a handler returning a Response. */
function stubFetch(routes) {
  const seen = [];
  globalThis.fetch = async (url, init = {}) => {
    const key = `${init.method ?? "GET"} ${url}`;
    seen.push({ key, init });
    const route = routes[key];
    if (!route) throw new TypeError(`fetch failed: ${key}`);
    return route(init);
  };
  return seen;
}

const cfSequence = (calls) => calls.map((c) => `${c.method} ${c.path}`);
const deploySequence = [
  `GET ${BASE}/subdomain`,
  `GET ${BASE}/scripts`,
  `PUT ${BASE}/scripts/tack`,
  `POST ${BASE}/scripts/tack/subdomain`,
  `PUT ${BASE}/scripts/tack-content`,
  `POST ${BASE}/scripts/tack-content/subdomain`,
];

async function test(name, fn) {
  try {
    await fn();
    console.log(`ok    ${name}`);
  } catch (e) {
    console.log(`FAIL  ${name}`);
    console.error(e);
    process.exitCode = 1;
  }
}

await test("fresh install downloads the release, deploys both Workers and returns a sign-in link", async () => {
  const cf = fakeCloudflare();
  const seen = stubFetch({
    [`GET ${RELEASE}/tack.js`]: () => new Response("export default {} // app"),
    [`GET ${RELEASE}/tack-content.js`]: () => new Response("export default {} // content"),
    [`GET ${APP_URL}/health`]: () => Response.json({ ok: true }),
    [`POST ${APP_URL}/api/v1/sign_in_link`]: () => Response.json({ result: { url: `${APP_URL}/auth/tok`, expires_in_minutes: 30 } }),
  });

  const result = await installTack({ accountId: ACCOUNT, request: cf.request, releaseBase: RELEASE });

  assert.deepEqual(cfSequence(cf.calls), deploySequence);
  const [, , app, appSub, content] = cf.calls;
  assert.equal(app.code, "export default {} // app");
  assert.equal(content.code, "export default {} // content");
  assert.deepEqual(app.metadata.migrations, { new_tag: "v1", new_sqlite_classes: ["Home", "Board"] });
  assert.equal(app.metadata.keep_bindings, undefined);
  const secret = app.metadata.bindings.find((b) => b.name === "TACK_ADMIN_KEY");
  assert.equal(secret.type, "secret_text");
  assert.match(secret.text, /^[0-9a-f]{64}$/);
  assert.deepEqual(app.metadata.bindings.find((b) => b.name === "CONTENT_ORIGIN"), { type: "plain_text", name: "CONTENT_ORIGIN", text: "https://tack-content.sky.workers.dev" });
  assert.deepEqual(content.metadata.bindings, [{ type: "service", name: "APP", service: "tack", entrypoint: "ContentEntrypoint" }]);
  assert.deepEqual(appSub.json, { enabled: true, previews_enabled: false });

  assert.deepEqual(seen.map((s) => s.key), [
    `GET ${RELEASE}/tack.js`,
    `GET ${RELEASE}/tack-content.js`,
    `GET ${APP_URL}/health`,
    `POST ${APP_URL}/api/v1/sign_in_link`,
  ]);
  const signIn = seen[3].init;
  assert.equal(signIn.headers.authorization, `Bearer ${secret.text}`);
  assert.equal(signIn.body, "{}");

  assert.equal(result.fresh, true);
  assert.equal(result.admin_key, secret.text);
  assert.equal(result.app_url, APP_URL);
  assert.equal(result.mcp_url, `${APP_URL}/mcp`);
  assert.equal(result.sign_in_url, `${APP_URL}/auth/tok`);
  assert.match(result.next[0], /sign_in_url/);
});

await test("fresh install whose address never answers returns sign_in_url null and says to call sign_in_link", async () => {
  const cf = fakeCloudflare();
  const seen = stubFetch({});
  const started = Date.now();

  const result = await installTack({ accountId: ACCOUNT, request: cf.request, appJs: "a", contentJs: "c", waitSeconds: 1 });

  assert.deepEqual(cfSequence(cf.calls), deploySequence);
  assert.ok(seen.length >= 1 && seen.every((s) => s.key === `GET ${APP_URL}/health`));
  assert.ok(Date.now() - started < 5_000, "gave up after waitSeconds");
  assert.equal(result.sign_in_url, null);
  assert.match(result.admin_key, /^[0-9a-f]{64}$/);
  assert.match(result.next[0], /sign_in_link/);
});

await test("fresh install without fetch returns sign_in_url null", async () => {
  const cf = fakeCloudflare();
  const saved = globalThis.fetch;
  delete globalThis.fetch;
  try {
    const result = await installTack({ accountId: ACCOUNT, request: cf.request, appJs: "a", contentJs: "c" });
    assert.equal(result.sign_in_url, null);
    assert.match(result.next[0], /sign_in_link/);
  } finally {
    globalThis.fetch = saved;
  }
});

await test("update keeps the secret and data and makes no sign-in link", async () => {
  const cf = fakeCloudflare({ existingScripts: ["tack", "tack-content"] });
  const seen = stubFetch({});

  const result = await installTack({ accountId: ACCOUNT, request: cf.request, appJs: "new app", contentJs: "new content" });

  assert.deepEqual(cfSequence(cf.calls), deploySequence);
  const app = cf.calls[2];
  assert.equal(app.code, "new app");
  assert.deepEqual(app.metadata.keep_bindings, ["secret_text", "r2_bucket"]);
  assert.equal(app.metadata.migrations, undefined);
  assert.equal(app.metadata.bindings.find((b) => b.type === "secret_text"), undefined);
  assert.equal(cf.calls[4].code, "new content");
  assert.deepEqual(seen, []);
  assert.equal(result.fresh, false);
  assert.equal(result.admin_key, null);
  assert.equal(result.sign_in_url, null);
});

await test("an account with no workers.dev subdomain stops before deploying", async () => {
  const calls = [];
  const request = async (method, path) => {
    calls.push(`${method} ${path}`);
    return { success: true, result: { subdomain: null } };
  };
  await assert.rejects(installTack({ accountId: ACCOUNT, request, appJs: "a", contentJs: "c" }), /no workers\.dev subdomain/);
  assert.deepEqual(calls, [`GET ${BASE}/subdomain`]);
});
