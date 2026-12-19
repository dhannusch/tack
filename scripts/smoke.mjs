// Proves a deployed Tack works end to end. Plain Node 22, no dependencies.
//
//   node scripts/smoke.mjs <tack-url> <key>
//   TACK_URL=https://tack.example.workers.dev TACK_KEY=... node scripts/smoke.mjs
//
// Prints one PASS, FAIL or SKIP line per check and exits 1 if any check fails.
// It makes boards that expire in an hour, and deletes them at the end even when a check fails.
// When it approves an OAuth client, it removes the agent that made, named "Tack smoke". It also makes
// two agents of its own for the onboarding checks, named "Tack smoke lead" and "Tack smoke second",
// and removes them too. On a Tack running on this computer it receives their wake-up itself.
import { createHash, createHmac, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { isDeepStrictEqual } from "node:util";

const base = (process.argv[2] ?? process.env.TACK_URL ?? "").replace(/\/+$/, "");
const key = process.argv[3] ?? process.env.TACK_KEY;
if (!base || !key) {
  console.error("Usage: node scripts/smoke.mjs <tack-url> <key>, or set TACK_URL and TACK_KEY.");
  process.exit(2);
}
const app = new URL(base);

const REQUIRED_TOOLS = ["onboard", "tack", "create_board", "read_responses", "reply", "share", "sign_in_link"];
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Smoke</title></head><body>
<h1>Hello from the smoke test</h1>
<button data-tack-send="pick" data-tack-data='{"label":"A"}'>Pick A</button>
</body></html>`;
const EDITED = "Edited by the smoke test";
const REPLY = "Got A. Thanks from the smoke test.";
const CLIENT_NAME = "Tack smoke";
const LEAD = "Tack smoke lead";
const SECOND = "Tack smoke second";

// ---- running checks ------------------------------------------------------------

class Skip extends Error {}
let failures = 0;

async function check(name, fn) {
  try {
    const note = await fn();
    console.log(`PASS ${name}${note ? `: ${note}` : ""}`);
    return true;
  } catch (e) {
    if (e instanceof Skip) {
      console.log(`SKIP ${name}: ${e.message}`);
      return false;
    }
    failures++;
    console.log(`FAIL ${name}: ${e.cause?.code ? `${e.message} (${e.cause.code})` : e.message}`);
    return false;
  }
}

function expect(ok, message) {
  if (!ok) throw new Error(message);
}

function need(value, what) {
  if (!value) throw new Skip(`needs ${what}`);
  return value;
}

// ---- talking to Tack -------------------------------------------------------------

function http(pathOrUrl, { method = "GET", headers = {}, body, redirect = "follow" } = {}) {
  const url = pathOrUrl.startsWith("http") ? pathOrUrl : `${base}${pathOrUrl}`;
  return fetch(url, { method, headers, body, redirect, signal: AbortSignal.timeout(20_000) });
}

let rpcId = 0;
async function rpc(method, params = {}, token = key) {
  const res = await http("/mcp", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  });
  expect(res.status === 200, `${method} answered ${res.status}`);
  const msg = await res.json();
  expect(!msg.error, `${method}: ${msg.error?.message}`);
  return msg.result;
}

async function tool(name, args = {}, token = key) {
  const result = await rpc("tools/call", { name, arguments: args }, token);
  const text = result.content?.find((c) => c.type === "text")?.text ?? "";
  expect(!result.isError, `${name}: ${text}`);
  if (result.structuredContent) return result.structuredContent;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function json(res, what) {
  if (!res.ok) throw new Error(`${what} answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

const fileText = (info) => info.contents?.find((f) => f.path === info.entry)?.content;
const b64url = (buf) => Buffer.from(buf).toString("base64url");
const cookieFrom = (res) => res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

/** Hidden inputs of an HTML form, such as a CSRF token, so the approve step can send them back. */
function hiddenInputs(html) {
  const decode = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  const out = {};
  for (const tag of html.match(/<input\b[^>]*>/gi) ?? []) {
    const attr = (n) => tag.match(new RegExp(`\\b${n}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i"))?.slice(1).find((v) => v !== undefined);
    if (attr("type")?.toLowerCase() === "hidden" && attr("name")) out[attr("name")] = decode(attr("value") ?? "");
  }
  return out;
}

// ---- the checks ------------------------------------------------------------------

let boardId, otherBoardId, wakeBoardId, tackId, version, previewUrl, shareToken, responseId, cookie, approved, madeAgents;

/** The owner's session, from a sign_in_link. */
async function signIn() {
  if (cookie) return cookie;
  const link = await tool("sign_in_link");
  const res = await http(link.url, { method: "POST", headers: { origin: app.origin }, redirect: "manual" });
  expect(res.status >= 300 && res.status < 400, `sign-in answered ${res.status}`);
  cookie = cookieFrom(res);
  expect(cookie, "sign-in set no cookie");
  return cookie;
}

async function coreChecks() {
  await check("create_board", async () => {
    const board = await tool("create_board", { title: "Smoke test", description: "Made by scripts/smoke.mjs. Safe to delete.", expires_in_hours: 1 });
    expect(board.id, `no board id in ${JSON.stringify(board)}`);
    boardId = board.id;
    return boardId;
  });

  await check("tack a page with a data-tack-send button", async () => {
    const t = await tool("tack", { board_id: need(boardId, "a board"), kind: "page", title: "Smoke page", content: PAGE, expires_in_hours: 1 });
    expect(t.id && t.version === 1, `unexpected result ${JSON.stringify(t).slice(0, 200)}`);
    tackId = t.id;
    version = t.version;
    return tackId;
  });

  await check("get_tack include_files returns the HTML", async () => {
    const info = await tool("get_tack", { board_id: boardId, tack_id: need(tackId, "a tack"), include_files: true });
    expect(fileText(info) === PAGE, "the entry file isn't the HTML that was tacked");
  });

  await check("edit_tack changes one string and bumps the version", async () => {
    const edited = await tool("edit_tack", { board_id: boardId, tack_id: need(tackId, "a tack"), edits: [{ find: "Hello from the smoke test", replace: EDITED }] });
    expect(edited.version === version + 1, `version went from ${version} to ${edited.version}`);
    const info = await tool("get_tack", { board_id: boardId, tack_id: tackId, include_files: true });
    expect(fileText(info)?.includes(EDITED), "get_tack doesn't show the edit");
    version = edited.version;
    // MCP results leave out the signed preview link; the web API still returns it.
    const res = await http("/api/v1/get_tack", { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify({ board_id: boardId, tack_id: tackId }) });
    previewUrl = (await json(res, "/api/v1/get_tack"))?.result?.preview_url;
    return `version ${version}`;
  });

  await check("set_state and get_state round-trip", async () => {
    const state = { smoke: { n: 1, tags: ["a", "b"], ok: true } };
    await tool("set_state", { board_id: boardId, tack_id: need(tackId, "a tack"), state });
    const got = await tool("get_state", { board_id: boardId, tack_id: tackId });
    expect(isDeepStrictEqual(got.smoke, state.smoke), `get_state returned ${JSON.stringify(got)}`);
  });

  await check("preview_url is sandboxed", async () => {
    if (!previewUrl) throw new Skip(tackId ? "tool results have no preview_url" : "needs a tack");
    const res = await http(previewUrl);
    expect(res.status === 200, `answered ${res.status}`);
    const csp = res.headers.get("content-security-policy") ?? "";
    expect(csp.startsWith("sandbox"), `content-security-policy is "${csp}"`);
    expect((await res.text()).includes(EDITED), "doesn't serve the edited version");
    return `content on separate origin: ${new URL(previewUrl).host !== app.host ? "yes" : "no"}`;
  });

  await check("share with respond access opens", async () => {
    const share = await tool("share", { board_id: need(boardId, "a board"), tack_id: need(tackId, "a tack"), access: "respond", expires_in_hours: 1, label: "Smoke test" });
    const m = String(share.url).match(/\/s\/([A-Za-z0-9_-]{16,})$/);
    expect(m, `share url is ${share.url}`);
    const res = await http(share.url);
    expect(res.status === 200, `share page answered ${res.status}`);
    expect((res.headers.get("content-type") ?? "").startsWith("text/html"), `share page is ${res.headers.get("content-type")}`);
    shareToken = m[1];
  });

  const viaShare = () => ({ "x-tack-share": need(shareToken, "a share link"), origin: app.origin });

  await check("owner signs in with a sign_in_link", async () => {
    const link = await tool("sign_in_link");
    const page = await http(link.url, { redirect: "manual" });
    expect(page.status === 200, `the sign-in page answered ${page.status}`);
    expect(/<form method="post"/.test(await page.text()), "the sign-in page has no Sign in form");
    const res = await http(link.url, { method: "POST", headers: { origin: app.origin }, redirect: "manual" });
    expect(res.status >= 300 && res.status < 400, `sign-in answered ${res.status}`);
    cookie = cookieFrom(res);
    expect(cookie, "sign-in set no cookie");
  });

  await check("board view defaults to cards, persists and rejects invalid or shared edits", async () => {
    const board_id = need(boardId, "a board");
    const path = `/ui/b/${board_id}`;
    const owner = { cookie: need(cookie, "an owner session"), origin: app.origin };
    const patch = (headers, default_view) => http(path, {
      method: "PATCH", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ default_view }),
    });
    const read = async (headers) => (await json(await http(path, { headers }), "board snapshot")).board.default_view;
    expect(await read(owner) === "cards", "missing cards fallback");
    await json(await patch(owner, "kanban"), "set default");
    expect((await tool("get_board", { board_id })).default_view === "kanban", "owner change missing");
    expect((await patch(owner, "grid")).status === 400, "invalid view accepted");
    const invalid = await http("/api/v1/update_board", {
      method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ board_id, default_view: "grid" }),
    });
    expect(invalid.status === 400, "API accepted an invalid view");
    const share = await tool("share", { board_id, access: "respond", expires_in_hours: 1 });
    const visitor = { "x-tack-share": new URL(share.url).pathname.split("/").pop(), origin: app.origin };
    expect(await read(visitor) === "kanban", "shared snapshot missing default");
    expect([403, 404].includes((await patch(visitor, "list")).status), "share could edit default");
    expect(await read(owner) === "kanban", "rejected edits changed default");
    await tool("update_board", { board_id, default_view: "table" });
    expect(await read(owner) === "table", "tool change missing");
  });

  await check("only the owner can dismiss the current question, once", async () => {
    const ids = { board_id: boardId, tack_id: tackId };
    const ask = "Keep this page?";
    const question = await tool("update_tack", { ...ids, card: { ask } });
    const path = `/ui/b/${boardId}/t/${tackId}`;
    const owner = { cookie: need(cookie, "an owner session"), origin: app.origin };
    const post = (action, headers, body) => http(`${path}/${action}`, {
      method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body),
    });
    const dismiss = (headers) => post("dismiss", headers, { ask, updated_at: question.updated_at });
    const count = async () => (await tool("list_boards")).find((b) => b.id === boardId)?.needs_you;
    expect(await count() === 1, "missing from Needs you");
    expect((await dismiss(viaShare())).status === 403, "a share link could dismiss");
    expect(!(await post("respond", viaShare(), { type: "ask_dismissed" })).ok, "a share link could forge a dismissal");
    await json(await dismiss(owner), "dismiss");
    expect(!(await dismiss(owner)).ok, "dismissed twice");
    const view = await json(await http(path, { headers: owner }), "reloaded tack");
    expect(view.tack.card.ask === null && await count() === 0, "still in Needs you");
    const responses = await tool("read_responses", ids);
    expect(responses.length === 1 && responses[0].type === "ask_dismissed" && responses[0].data.ask === ask, "missing or duplicate dismissal");
    await tool("update_tack", { ...ids, card: { ask } });
    expect(!(await dismiss(owner)).ok, "an old dismissal closed a new question");
    expect(await count() === 1, "the new question didn't return to Needs you");
  });

  await check("respond through the share link", async () => {
    const res = await http(`/ui/b/${boardId}/t/${tackId}/respond`, {
      method: "POST",
      headers: { ...viaShare(), "content-type": "application/json" },
      body: JSON.stringify({ type: "pick", data: { label: "A" } }),
    });
    const r = await json(res, "respond");
    expect(r.type === "pick" && r.data?.label === "A", `stored ${JSON.stringify(r)}`);
  });

  await check("read_responses returns it", async () => {
    need(shareToken, "a share link");
    const list = await tool("read_responses", { board_id: boardId, tack_id: tackId });
    const r = Array.isArray(list) && list.find((x) => x.type === "pick" && x.data?.label === "A");
    expect(r, `read_responses returned ${JSON.stringify(list).slice(0, 200)}`);
    responseId = r.id;
  });

  await check("reply", async () => {
    const r = await tool("reply", { board_id: boardId, response_id: need(responseId, "a response"), text: REPLY });
    expect(r.reply === REPLY, `reply stored as ${JSON.stringify(r.reply)}`);
  });

  await check("reply shows on the shared tack", async () => {
    need(responseId, "a reply");
    const view = await json(await http(`/ui/b/${boardId}/t/${tackId}`, { headers: viaShare() }), "shared tack");
    expect(view.responses?.some((r) => r.reply === REPLY), "the reply isn't in the tack's responses");
  });

  await check("update_board renames a section and keeps its tacks", async () => {
    await tool("move_tack", { board_id: need(boardId, "a board"), tack_id: need(tackId, "a tack"), section: "Plan" });
    const board = await tool("update_board", { board_id: boardId, rename_sections: { Plan: "Days" } });
    expect(board.sections?.includes("Days") && !board.sections.includes("Plan"), `sections are ${JSON.stringify(board.sections)}`);
    const t = await tool("get_tack", { board_id: boardId, tack_id: tackId });
    expect(t.section === "Days", `the tack's section is ${JSON.stringify(t.section)}`);
  });

  await check("move_tack with to_board_id moves it and its share link", async () => {
    const other = await tool("create_board", { title: "Smoke test 2", description: "Made by scripts/smoke.mjs. Safe to delete.", expires_in_hours: 1 });
    otherBoardId = other.id;
    const moved = await tool("move_tack", { board_id: need(boardId, "a board"), tack_id: need(tackId, "a tack"), to_board_id: otherBoardId });
    expect(moved.board_id === otherBoardId && moved.url?.endsWith(`/b/${otherBoardId}/t/${tackId}`), `returned ${JSON.stringify({ board_id: moved.board_id, url: moved.url })}`);
    const left = await tool("get_board", { board_id: boardId });
    expect(!left.tacks.some((t) => t.id === tackId), "the tack is still on the first board");
    const res = await http(`/ui/b/${otherBoardId}/t/${tackId}`, { headers: viaShare() });
    expect(res.ok, `its share link answered ${res.status} after the move`);
  });
}

async function oauthChecks() {
  let as, resource, clientId, callback, tokens;
  const redirectUri = "http://127.0.0.1:9/cb";
  const verifier = b64url(randomBytes(32));
  const state = b64url(randomBytes(16));
  const params = () => ({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    code_challenge: b64url(createHash("sha256").update(verifier).digest()),
    code_challenge_method: "S256",
    state,
    resource,
  });

  const found = await check("oauth discovery", async () => {
    const res = await http("/.well-known/oauth-authorization-server");
    if (res.status === 404) throw new Skip("this Tack has no OAuth server (404)");
    as = await json(res, "authorization server metadata");
    for (const k of ["authorization_endpoint", "token_endpoint", "registration_endpoint"]) expect(as[k], `metadata has no ${k}`);
    expect(as.code_challenge_methods_supported?.includes("S256"), "metadata doesn't list S256 in code_challenge_methods_supported");
    let pr = null;
    for (const path of ["/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-protected-resource"]) {
      const r = await http(path);
      if (r.ok) {
        pr = await r.json();
        break;
      }
    }
    expect(pr?.authorization_servers?.length, "no protected resource metadata with authorization_servers");
    resource = pr.resource ?? `${base}/mcp`;
  });
  if (!found) return;

  await check("oauth register a client", async () => {
    const res = await http(as.registration_endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ client_name: CLIENT_NAME, redirect_uris: [redirectUri], token_endpoint_auth_method: "none" }),
    });
    const client = await json(res, "register");
    expect(client.client_id, `no client_id in ${JSON.stringify(client)}`);
    clientId = client.client_id;
  });

  let form = {};
  await check("oauth authorize page", async () => {
    const q = new URLSearchParams(params());
    need(clientId && cookie, "a client and an owner session");
    const res = await http(`${as.authorization_endpoint}?${q}`, { headers: { cookie } });
    expect(res.status === 200, `answered ${res.status}`);
    form = hiddenInputs(await res.text());
  });

  await check("oauth approve redirects with a code", async () => {
    need(clientId && cookie, "a client and an owner session");
    const body = new URLSearchParams({ ...form, ...params(), decision: "approve" });
    const res = await http(as.authorization_endpoint, { method: "POST", headers: { cookie, origin: app.origin }, body, redirect: "manual" });
    if (res.status < 300 || res.status >= 400) throw new Error(`approve answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
    callback = new URL(res.headers.get("location") ?? "", as.authorization_endpoint);
    expect(`${callback.origin}${callback.pathname}` === redirectUri, `redirected to ${callback}`);
    expect(!callback.searchParams.get("error"), `error=${callback.searchParams.get("error")}`);
    expect(callback.searchParams.get("state") === state, "state didn't round-trip");
    expect(callback.searchParams.get("code"), "no code");
    approved = true;
  });

  const token = (fields) => http(as.token_endpoint, { method: "POST", body: new URLSearchParams({ client_id: clientId, resource, ...fields }) });

  await check("oauth token exchange", async () => {
    const code = need(callback?.searchParams.get("code"), "a code");
    tokens = await json(await token({ grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: verifier }), "token");
    expect(tokens.access_token && tokens.refresh_token, "no access_token or refresh_token");
    expect(String(tokens.token_type).toLowerCase() === "bearer", `token_type is ${tokens.token_type}`);
  });

  await check("tools/list with the access token", async () => {
    const { tools } = await rpc("tools/list", {}, need(tokens?.access_token, "an access token"));
    expect(tools.some((t) => t.name === "tack"), "the tack tool is missing");
  });

  // On the smoke agent, which is removed at the end, so no real agent's wake-up changes.
  await check("connect_wakeup with needs_key asks the owner for the key", async () => {
    const r = await tool("connect_wakeup", { method: "webhook", url: "https://example.com/tack-smoke", needs_key: true }, need(tokens?.access_token, "an access token"));
    const link = new URL(r.link ?? "", base);
    const id = link.searchParams.get("connect");
    expect(r.method === "needs_key" && link.pathname === "/settings" && id, `answered ${JSON.stringify(r)}`);
    expect(r.tell_the_person?.includes(r.link), "tell_the_person doesn't give the link");
    const home = await json(await http("/ui/home", { headers: { cookie } }), "/ui/home");
    expect(home.waiting?.some((a) => a.id === id), "home doesn't list the agent as waiting for its key");
  });

  await check("oauth refresh rotates the refresh token", async () => {
    const old = need(tokens?.refresh_token, "a refresh token");
    const fresh = await json(await token({ grant_type: "refresh_token", refresh_token: old }), "refresh");
    expect(fresh.access_token && fresh.refresh_token && fresh.refresh_token !== old, "refresh didn't return a new refresh token");
    await rpc("tools/list", {}, fresh.access_token);
    const reuse = await token({ grant_type: "refresh_token", refresh_token: old });
    const err = await reuse.json().catch(() => ({}));
    expect(!reuse.ok && err.error === "invalid_grant", `reusing the old refresh token answered ${reuse.status} ${JSON.stringify(err)}`);
  });
}


// ---- onboarding and the shared wake-up ----------------------------------------------
// On two agents made here and removed at the end, so no real agent's setup or wake-up changes.

/** Receives wake-ups on this computer. Only a Tack running here may wake an http:// address. */
function receiver() {
  const arrived = [], waiting = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c)).on("end", () => {
      res.writeHead(200).end("ok");
      const wake = { headers: req.headers, body };
      if (waiting.length) waiting.shift()(wake);
      else arrived.push(wake);
    });
  });
  const next = () => Promise.race([
    arrived.length ? Promise.resolve(arrived.shift()) : new Promise((resolve) => waiting.push(resolve)),
    new Promise((_, no) => setTimeout(() => no(new Error("no wake-up arrived within 15 seconds")), 15_000)),
  ]);
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ url: `http://127.0.0.1:${server.address().port}/wake`, next, close: () => server.close() })));
}

/** Standard Webhooks: v1, base64 HMAC-SHA256 of "id.timestamp.body", keyed with a whsec_ secret's bytes. */
function signedBy(secret, { headers, body }) {
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const want = createHmac("sha256", key).update(`${headers["webhook-id"]}.${headers["webhook-timestamp"]}.${body}`).digest("base64");
  return String(headers["webhook-signature"] ?? "").split(" ").includes(`v1,${want}`);
}

const local = ["localhost", "127.0.0.1", "[::1]"].includes(app.hostname);

async function onboardingChecks() {
  const agents = {};
  const made = await check("owner makes two agents for the onboarding checks", async () => {
    await signIn();
    for (const name of [LEAD, SECOND]) {
      const r = await json(await http("/ui/agents", { method: "POST", headers: { cookie, origin: app.origin, "content-type": "application/json" }, body: JSON.stringify({ name }) }), "making an agent");
      agents[name] = { id: r.agent.id, key: r.key };
    }
    madeAgents = true;
  });
  if (!made) return;
  const lead = agents[LEAD], second = agents[SECOND];
  const as = (who) => (name, args) => tool(name, args, who.key);

  await check("onboard returns steps for grok", async () => {
    await rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "grok-bot", title: "Grok Bot", version: "1" } }, lead.key);
    const o = await as(lead)("onboard", { bot_name: "Lead" });
    expect(o.platform?.id === "grok", `platform is ${o.platform?.id}`);
    expect(isDeepStrictEqual(o.steps.map((s) => s.id), ["name", "wake", "welcome", "phone", "future_bots"]), `steps are ${o.steps.map((s) => s.id)}`);
    for (const step of o.steps) {
      const picks = step.options.filter((x) => x.recommended);
      expect(step.ask_the_person && picks.length === 1 && picks[0].reason, `${step.id} needs a question and one recommended option with a reason`);
      for (const opt of step.options) expect(isDeepStrictEqual(opt.calls.at(-1), { op: "onboard", args: { step: step.id, answer: opt.id } }), `${step.id}/${opt.id} doesn't end by recording its answer`);
    }
    const wake = o.steps.find((s) => s.id === "wake").options.find((x) => x.recommended);
    expect(wake.id === "webhook" && wake.calls[0].args.needs_key === true, `wake recommends ${JSON.stringify(wake.calls[0])}`);
    const rule = o.steps.find((s) => s.id === "future_bots").options.find((x) => x.id === "yes").save_to_memory;
    expect(rule === `Any new bot connects to Tack (${base}/mcp) and calls \`onboard\` first.`, `the rule is ${rule}`);
    return `${o.progress.total} steps`;
  });

  await check("onboard returns steps for generic", async () => {
    await rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "tack-smoke", version: "1" } }, second.key);
    const o = await as(second)("onboard", {});
    expect(o.platform?.id === "generic" && /platform/.test(o.platform.known_from), `platform is ${o.platform?.id}: ${o.platform?.known_from}`);
    const wake = o.steps.find((s) => s.id === "wake");
    const hook = wake?.options.find((x) => x.id === "webhook");
    expect(hook?.how.startsWith("First check whether a webhook can start you"), "the webhook option doesn't say to check first");
    expect(wake.options.find((x) => x.recommended)?.id === "none", "an unknown product should be recommended a wake-up that always works");
    return `${o.progress.total} steps`;
  });

  await check("a tool result reminds an agent that hasn't onboarded", async () => {
    const info = await as(second)("tack_info");
    expect(String(info.onboarding).startsWith("New here? Call onboard"), `tack_info's onboarding is ${JSON.stringify(info.onboarding)}`);
  });

  await check("onboard records progress", async () => {
    const r = await as(lead)("onboard", { step: "name", answer: "suggested" });
    expect(r.progress.answered === 1 && r.steps[0].status === "done", `progress is ${JSON.stringify(r.progress)}`);
    const again = await as(lead)("onboard", {});
    expect(again.progress.answered === 1 && again.progress.next === "wake", `after reading again, progress is ${JSON.stringify(again.progress)}`);
    const skipped = await as(lead)("onboard", { step: "phone", answer: "skip" });
    expect(skipped.steps.find((s) => s.id === "phone").status === "skipped", "a skipped step isn't marked skipped");
  });

  // The lead agent hasn't made any other call yet, so no reminder was due: one missing now means it stopped.
  await check("the reminder stops once onboarding is done", async () => {
    for (const [step, answer] of [["welcome", "no"], ["future_bots", "no"], ["wake", "webhook"]]) await as(lead)("onboard", { step, answer });
    const info = await as(lead)("tack_info");
    expect(!("onboarding" in info), `tack_info still says ${JSON.stringify(info.onboarding)}`);
    const api = await json(await http("/api/v1/tack_info", { method: "POST", headers: { authorization: `Bearer ${lead.key}`, "content-type": "application/json" }, body: "{}" }), "/api/v1/tack_info");
    expect(api.result && !("onboarding" in api), `the web API still says ${JSON.stringify(api.onboarding)}`);
  });

  let hook, secret;
  await check("connect_wakeup shares the lead agent's webhook with its product", async () => {
    hook = local ? await receiver() : null;
    const r = await as(lead)("connect_wakeup", { method: "webhook", url: hook?.url ?? "https://example.com/tack-smoke", share_with_platform: true });
    expect(r.method === "webhook" && r.shared === true && r.signing_secret, `answered ${JSON.stringify(r)}`);
    secret = r.signing_secret;
  });

  await check("a second agent of that product wakes through the shared webhook", async () => {
    const o = await as(second)("onboard", { platform: "grok", bot_name: "Second" });
    expect(o.shared_wakeup?.from === LEAD, `shared_wakeup is ${JSON.stringify(o.shared_wakeup)}`);
    expect(o.steps.find((s) => s.id === "wake").options.find((x) => x.recommended)?.id === "shared", "the wake step doesn't recommend the shared wake-up");
    const r = await as(second)("connect_wakeup", { method: "shared" });
    expect(r.method === "shared" && r.wakes_through === LEAD, `answered ${JSON.stringify(r)}`);
    const info = await as(second)("tack_info");
    expect(info.wakes_through === LEAD, `tack_info says ${JSON.stringify(info)}`);
    const { agents: listed } = await json(await http("/ui/agents", { headers: { cookie } }), "/ui/agents");
    const row = listed.find((a) => a.id === second.id);
    expect(row?.shared_wake?.from?.name === LEAD, `Settings shows ${JSON.stringify(row?.shared_wake)}`);
    expect(!JSON.stringify(listed).includes(secret.slice(6)), "/ui/agents shows the shared webhook's secret");
  });

  await check("the shared wake-up names the agent the answer is for", async () => {
    if (!hook) throw new Skip("needs a Tack on this computer to receive the wake-up");
    const board = await as(second)("create_board", { title: "Smoke wake", description: "Made by scripts/smoke.mjs. Safe to delete.", expires_in_hours: 1 });
    wakeBoardId = board.id;
    const t = await as(second)("tack", { board_id: board.id, kind: "note", title: "Smoke note", data: { text: "Respond to me" }, expires_in_hours: 1 });
    const owner = { cookie, origin: app.origin, "content-type": "application/json" };
    await json(await http(`/ui/b/${board.id}/t/${t.id}/respond`, { method: "POST", headers: owner, body: JSON.stringify({ type: "pick", data: { label: "A" } }) }), "respond");
    await json(await http(`/ui/b/${board.id}/remind`, { method: "POST", headers: owner }), "remind");
    const wake = await hook.next();
    const body = JSON.parse(wake.body);
    expect(body.for_agent?.id === second.id && body.for_agent?.name === SECOND, `for_agent is ${JSON.stringify(body.for_agent)}`);
    expect(body.note === `This answer is for ${SECOND}. If you're not ${SECOND}, pass it to ${SECOND}.`, `note is ${JSON.stringify(body.note)}`);
    expect(body.text.includes(`pass this message to ${SECOND}`), `text is ${JSON.stringify(body.text)}`);
    expect(signedBy(secret, wake), "the wake-up isn't signed with the lead agent's secret");
    return "signed with the shared webhook's secret";
  });

  await check("a tack made by one bot shows it and its wake-up names the bot", async () => {
    const board = need(wakeBoardId, "the wake-up board");
    await as(second)("read_responses", { board_id: board });
    const t = await as(second)("tack", { board_id: board, kind: "note", title: "Scout's note", data: { text: "From Scout" }, bot: "Scout", expires_in_hours: 1 });
    const snap = await json(await http(`/ui/b/${board}`, { headers: { cookie } }), "the board");
    expect(snap.tacks.find((x) => x.id === t.id)?.bot === "Scout", "the board doesn't say Scout made the tack");
    expect(snap.activity.some((a) => a.actor === "Scout" && a.tack_id === t.id), "the activity doesn't say Scout tacked it");
    if (!hook) throw new Skip("needs a Tack on this computer to receive the wake-up");
    const owner = { cookie, origin: app.origin, "content-type": "application/json" };
    await json(await http(`/ui/b/${board}/t/${t.id}/respond`, { method: "POST", headers: owner, body: JSON.stringify({ type: "pick", data: { label: "B" } }) }), "respond");
    await json(await http(`/ui/b/${board}/remind`, { method: "POST", headers: owner }), "remind");
    const body = JSON.parse((await hook.next()).body);
    expect(body.bot === "Scout" && body.for_agent?.id === second.id, `bot is ${body.bot}, for_agent is ${JSON.stringify(body.for_agent)}`);
    expect(body.note === "This answer is for Scout. If you're not Scout, pass it to Scout.", `note is ${JSON.stringify(body.note)}`);
    hook.close();
  });
}

// ---- run ---------------------------------------------------------------------------

console.log(`Smoke testing ${base}`);
try {
  const up = await check("health", async () => {
    const body = await json(await http("/health"), "/health");
    expect(body.ok === true, `body is ${JSON.stringify(body)}`);
    return body.version && `version ${body.version}`;
  });
  const connected = up && (await check("mcp initialize", async () => {
    const init = await rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "tack-smoke", version: "1" } });
    expect(init.protocolVersion && init.capabilities?.tools, `initialize returned ${JSON.stringify(init).slice(0, 200)}`);
    const note = await http("/mcp", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    });
    expect(note.status === 202, `notifications/initialized answered ${note.status}`);
    return `protocol ${init.protocolVersion}`;
  }));
  if (connected) {
    await check("mcp tools/list", async () => {
      const names = (await rpc("tools/list")).tools.map((t) => t.name);
      const missing = REQUIRED_TOOLS.filter((n) => !names.includes(n));
      expect(!missing.length, `missing ${missing.join(", ")}`);
      return `${names.length} tools`;
    });
    await coreChecks();
    await oauthChecks();
    await onboardingChecks();
  } else {
    console.log("Stopped. The other checks need health and mcp initialize to pass.");
  }
} finally {
  if (boardId) {
    await check("delete_board", async () => {
      await tool("delete_board", { board_id: boardId });
      const boards = await tool("list_boards");
      expect(Array.isArray(boards) && !boards.some((b) => b.id === boardId), "the board is still listed");
    });
  }
  if (otherBoardId) await check("delete the second board", async () => { await tool("delete_board", { board_id: otherBoardId }); });
  if (wakeBoardId) await check("delete the wake-up board", async () => { await tool("delete_board", { board_id: wakeBoardId }); });
  if (madeAgents) {
    await check("remove the onboarding agents", async () => {
      const { agents } = await json(await http("/ui/agents", { headers: { cookie } }), "/ui/agents");
      for (const a of agents.filter((x) => x.name === LEAD || x.name === SECOND)) await json(await http(`/ui/agents/${a.id}`, { method: "DELETE", headers: { cookie, origin: app.origin } }), "removing an agent");
    });
  }
  if (approved) {
    await check("remove the OAuth agent", async () => {
      const { agents } = await json(await http("/ui/agents", { headers: { cookie } }), "/ui/agents");
      const smoke = agents.filter((a) => a.name === CLIENT_NAME);
      expect(smoke.length, `no agent named ${CLIENT_NAME}`);
      for (const a of smoke) await json(await http(`/ui/agents/${a.id}`, { method: "DELETE", headers: { cookie, origin: app.origin } }), "removing the agent");
    });
  }
  if (cookie) await http("/auth/sign-out", { method: "POST", headers: { cookie, origin: app.origin }, redirect: "manual" }).catch(() => {});
}
console.log(failures ? `${failures} check${failures === 1 ? "" : "s"} failed` : "All checks passed");
process.exit(failures ? 1 : 0);
