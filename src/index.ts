import { WorkerEntrypoint } from "cloudflare:workers";
import { type Env, HttpError, json, homeStub, boardStub, safeEqual, expiryFrom, OWNER } from "./util";
import { type Actor, transferTack } from "./board";
import { PRIMARY_AGENT, wakeHook } from "./home";
import { PLATFORMS, sharesWake } from "./platforms";
import { maskedWakeHeaders, maskedWakeKey, sendTestWake, wakeSettings, wakeUndelivered } from "./wake";
import { handleMcp } from "./mcp";
import { handleOAuth } from "./oauth";
import { OPS, runOp, onboardingNudge } from "./ops";
import { onboardingProgress } from "./onboarding";
import { serveContent, contentUrl, contentOrigin } from "./content";
import { connectDoc, GUIDE, llmsTxt } from "./guide";
import { KIT_CSS } from "./kit";
import { boardPage, tackPage, homePage, settingsPage, messagePage, signedOutPage, signInPage } from "./ui/pages";

export { Home } from "./home";
export { Board } from "./board";

import { VERSION } from "./version";
import { servePwa } from "./pwa";

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    try {
      if (!env.TACK_ADMIN_KEY || env.TACK_ADMIN_KEY.length < 24) {
        return messagePage("Tack isn't set up yet", "The TACK_ADMIN_KEY secret is missing or too short. Ask your agent to finish the install.", 503);
      }
      const url = new URL(request.url);
      // Requests for the content hostname only ever get content.
      if (env.CONTENT_ORIGIN && url.origin === new URL(env.CONTENT_ORIGIN).origin) return serveContent(request, env);
      // Without a content hostname, content shares the app's origin. Only local development may do that.
      if (!env.CONTENT_ORIGIN && (url.pathname.startsWith("/_c/") || url.pathname === "/_rt.js")) {
        if (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return serveContent(request, env);
        return new Response(
          "Tack won't serve tack content: CONTENT_ORIGIN is not set. Set it to the tack-content Worker's address, such as https://tack-content.<subdomain>.workers.dev, in the vars of wrangler.jsonc, then deploy again. Running the installer sets it for you.",
          { status: 503, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } },
        );
      }
      return await route(request, env, ctx, url);
    } catch (e) {
      return errorResponse(e, request);
    }
  },
} satisfies ExportedHandler<Env>;

/** The content Worker forwards here over a service binding. Only content is ever served. */
export class ContentEntrypoint extends WorkerEntrypoint<Env> {
  async fetch(request: Request): Promise<Response> {
    try {
      return await serveContent(request, this.env);
    } catch (e) {
      return new Response(e instanceof Error ? e.message : "Error", { status: 500 });
    }
  }
}

// ---- routing -----------------------------------------------------------------

async function route(request: Request, env: Env, ctx: ExecutionContext, url: URL): Promise<Response> {
  const path = url.pathname;
  const method = request.method;
  const origin = url.origin;

  // Public, unauthenticated
  if (path === "/health") return json({ ok: true, version: VERSION });
  const pwa = method === "GET" ? servePwa(path) : null;
  if (pwa) return pwa;
  if (path === "/agents.md") return text(connectDoc(origin), "text/markdown");
  if (path === "/guide.md") return text(GUIDE, "text/markdown");
  if (path === "/llms.txt") return text(llmsTxt(origin), "text/plain");
  if (path === "/kit.css") return text(KIT_CSS, "text/css", { "access-control-allow-origin": "*", "cache-control": "public, max-age=300" });
  if (path === "/openapi.json") return json(openapi(origin), 200, { "access-control-allow-origin": "*" });
  if (path === "/.well-known/poppy.json") return json(poppy(origin), 200, { "access-control-allow-origin": "*" });

  if (path.startsWith("/.well-known/oauth-") || path.startsWith("/oauth/")) {
    return handleOAuth(request, env, url, { owner: () => isOwner(request, env, url), sameOrigin: sameOrigin(request) });
  }

  // Agents
  if (path === "/mcp") {
    const agent = await agentContext(request, env);
    if (!agent) return unauthorized(origin);
    await rememberOrigin(env, origin);
    return handleMcp(request, { env, origin, ...agent });
  }
  const api = path.match(/^\/api\/v1\/([a-z_]+)$/);
  if (api) {
    const agent = await agentContext(request, env);
    if (!agent) return unauthorized(origin);
    if (method !== "POST") return json({ error: "Use POST with a JSON body" }, 405, { allow: "POST" });
    if (!OPS[api[1]]) return json({ error: `Unknown operation ${api[1]}. See ${origin}/openapi.json` }, 404);
    const args = await request.json().catch(() => ({})) as Record<string, unknown>;
    await rememberOrigin(env, origin);
    const ctx = { env, origin, ...agent };
    const result = await runOp(api[1], args, ctx);
    const onboarding = await onboardingNudge(api[1], ctx);
    return json({ result, ...(onboarding ? { onboarding } : {}) });
  }

  // Sign-in
  const auth = path.match(/^\/auth\/([A-Za-z0-9_-]{20,})$/);
  const expiredLink = () => messagePage("This sign-in link has expired", "Ask your agent for a new one. Links work once and last 30 minutes.", 410);
  if (auth && method === "GET") return (await homeStub(env).peekSigninLink(auth[1])) ? signInPage() : expiredLink();
  if (auth && method === "POST") {
    if (!sameOrigin(request)) return messagePage("This request didn't come from Tack", "Open your sign-in link again and press Sign in.", 403);
    const session = await homeStub(env).redeemSigninLink(auth[1]);
    if (!session) return expiredLink();
    await rememberOrigin(env, origin);
    return new Response(null, { status: 303, headers: { location: "/?signed-in", "set-cookie": sessionCookie(url, session), "cache-control": "no-store" } });
  }
  // A sign-in link pasted on the signed-out page. A home-screen app keeps its own cookies, so links
  // opened in the browser don't sign it in; pasting the link there does.
  if (path === "/auth/paste" && method === "POST") {
    if (!sameOrigin(request)) return messagePage("This request didn't come from Tack", "Paste your sign-in link again.", 403);
    const link = String((await request.formData().catch(() => null))?.get("link") ?? "");
    const token = link.match(/\/auth\/([A-Za-z0-9_-]{20,})/)?.[1];
    const session = token ? await homeStub(env).redeemSigninLink(token) : null;
    if (!session) return expiredLink();
    await rememberOrigin(env, origin);
    return new Response(null, { status: 303, headers: { location: "/?signed-in", "set-cookie": sessionCookie(url, session), "cache-control": "no-store" } });
  }
  if (path === "/auth/sign-out" && method === "POST") {
    if (!sameOrigin(request)) return json({ error: "Bad origin" }, 403);
    const s = readSession(request, url);
    if (s) await homeStub(env).endSession(s);
    return new Response(null, { status: 303, headers: { location: "/", "set-cookie": clearCookie(url) } });
  }

  // Share links
  const share = path.match(/^\/s\/([A-Za-z0-9_-]{16,})(?:\/t\/([a-z0-9]+))?\/?$/);
  if (share && method === "GET") {
    const s = await homeStub(env).openShare(share[1]);
    if (!s) return messagePage("This link doesn't work anymore", "It may have expired or been turned off. Ask the person who sent it for a new one.", 404);
    const viewer = viewerFor(s);
    if (s.tack_id || share[2]) {
      const tackId = s.tack_id ?? share[2]!;
      if (s.tack_id && share[2] && share[2] !== s.tack_id) return messagePage("Not shared", "This link only opens one tack.", 403);
      return tackPage({ boardId: s.board_id, tackId, share: share[1], viewer, interactive: s.access === "respond", owner: false, singleTack: !!s.tack_id });
    }
    return boardPage({ boardId: s.board_id, share: share[1], viewer, interactive: s.access === "respond", owner: false });
  }

  // Everything below is the owner's, or the viewer API (owner or share).
  if (path.startsWith("/ui/")) return uiApi(request, env, url);

  const owner = await isOwner(request, env, url);
  if (!owner) {
    if (path === "/" || path.startsWith("/b/") || path === "/settings") return signedOutPage();
    return messagePage("Not found", "There's nothing here.", 404);
  }
  if (path === "/") return homePage();
  if (path === "/settings") return settingsPage();
  const b = path.match(/^\/b\/([a-z0-9]+)\/?$/);
  if (b) return boardPage({ boardId: b[1], viewer: "You", interactive: true, owner: true });
  const t = path.match(/^\/b\/([a-z0-9]+)\/t\/([a-z0-9]+)\/?$/);
  if (t) return tackPage({ boardId: t[1], tackId: t[2], viewer: "You", interactive: true, owner: true, singleTack: false });
  return messagePage("Not found", "There's nothing here.", 404);
}

// ---- viewer API (used by Tack's own pages) ------------------------------------

async function uiApi(request: Request, env: Env, url: URL): Promise<Response> {
  const path = url.pathname;
  const method = request.method;
  const owner = await isOwner(request, env, url);
  if (method !== "GET" && !sameOrigin(request)) return json({ error: "Bad origin" }, 403);

  // Owner-only management
  if (path === "/ui/home" && owner) {
    const home = homeStub(env);
    const [boards, shares, agents] = await Promise.all([home.listBoards(), home.listShares(), home.listAgents()]);
    // Agents whose webhook waits for the owner to paste its key, for the banner on home and boards.
    const waiting = agents.filter((a) => a.wake_method === "needs_key").map((a) => ({ id: a.id, name: a.name, wake_url: a.wake_url }));
    return json({ boards, shares, waiting });
  }
  if (path === "/ui/boards" && method === "POST" && owner) {
    const body = await request.json() as { title?: string; description?: string };
    const title = String(body.title ?? "").trim() || "New board";
    const description = String(body.description ?? "").trim() || undefined;
    const result = await runOp("create_board", { title, description }, { env, actor: ownerActor(), origin: url.origin });
    return json(result);
  }
  if (path === "/ui/agents" && owner) {
    const home = homeStub(env);
    if (method === "GET") {
      await home.ensurePrimary();
      // Header values, keys and the signing secret never go to the browser, nor those of a shared webhook.
      const all = await home.listAgents();
      const agents = all.map((agent) => {
        const { wake_secret: _s, wake_owner_key: _k, wake_headers_json: h, onboarding_json: _o, wake_shared, ...a } = agent;
        const hook = wakeHook(agent, all);
        const progress = onboardingProgress(agent);
        return {
          ...a, platform: sharesWake(agent.platform) ? { id: agent.platform, name: PLATFORMS[agent.platform].name } : null,
          wake_shared: !!wake_shared, wake_headers: maskedWakeHeaders(h), wake_key: maskedWakeKey(agent),
          shared_wake: hook && hook.id !== agent.id ? { from: { id: hook.id, name: hook.name }, wake_key: maskedWakeKey(hook) } : null,
          setup: progress.complete ? null : { answered: progress.answered, total: progress.total },
        };
      });
      return json({ agents, origin: url.origin });
    }
    if (method === "POST") {
      const body = await request.json() as { name?: string; connects_via?: "mcp" | "api" };
      const { agent, key } = await home.createAgent(body.name || "New agent", body.connects_via ?? "mcp");
      return json({ agent, key, prompt: `Connect to my Tack at ${url.origin} using this key: ${key}\nSetup steps: ${url.origin}/agents.md` });
    }
  }
  const agentDel = path.match(/^\/ui\/agents\/([a-z0-9]+)$/);
  if (agentDel && owner && method === "PATCH") {
    const name = String(((await request.json()) as { name?: string }).name ?? "").trim().slice(0, 60);
    if (!name) return json({ error: "Give the agent a name" }, 400);
    await homeStub(env).updateAgent(agentDel[1], { name });
    return json({ ok: true });
  }
  if (agentDel && owner && method === "DELETE") {
    await homeStub(env).deleteAgent(agentDel[1]);
    return json({ ok: true });
  }
  // The owner finishes an agent's webhook. A webhook is saved only once a test through the real path
  // gets a 2xx, unless the owner says to save it anyway. Then the agent gets what was waiting for it.
  const wake = path.match(/^\/ui\/agents\/([a-z0-9]+)\/wake$/);
  if (wake && owner && method === "PATCH") {
    const home = homeStub(env);
    const agent = await home.getAgent(wake[1]);
    if (!agent) return json({ error: "That agent isn't connected anymore" }, 404);
    const form = await request.json() as Parameters<typeof wakeSettings>[1] & { anyway?: boolean; share?: boolean };
    const next = wakeSettings(agent, form, url.origin);
    const test = next.wake_method === "webhook" && form.anyway !== true ? await sendTestWake({ ...agent, ...next }) : null;
    if (test && !test.ok) return json({ saved: false, status: test.status, error: test.error });
    await home.updateAgent(agent.id, next);
    // "Use this for all my <product> agents": only for a product Tack knows, so it's clear who shares it.
    if (next.wake_method === "webhook" && typeof form.share === "boolean" && sharesWake(agent.platform)) await home.setWakeShared(agent.id, form.share);
    if (next.wake_method === "webhook") {
      const all = await home.listAgents();
      await wakeUndelivered(env, all.filter((a) => wakeHook(a, all)?.id === agent.id).map((a) => a.id));
    }
    return json({ saved: true, status: test?.status });
  }
  if (path === "/ui/shares" && owner && method === "POST") {
    const body = await request.json() as { board_id: string; tack_id?: string | null; access?: string; expires_in_hours?: number | null; label?: string };
    await boardStub(env, body.board_id).boardInfo();
    const { share, token } = await homeStub(env).createShare({
      board_id: body.board_id, tack_id: body.tack_id ?? null, access: body.access === "view" ? "view" : "respond",
      label: body.label?.slice(0, 60) || null, expires_at: body.expires_in_hours === null ? null : expiryFrom(body.expires_in_hours ?? 168),
    });
    return json({ ...share, url: `${url.origin}/s/${token}` });
  }
  if (path === "/ui/shares" && owner && method === "GET") {
    const shares = await homeStub(env).listShares(url.searchParams.get("board") ?? undefined);
    // A link to one tack is listed by the tack's title.
    const titles = new Map<string, string>();
    await Promise.all([...new Set(shares.filter((s) => s.tack_id).map((s) => s.board_id))].map(async (b) => {
      for (const t of await boardStub(env, b).listTacks().catch(() => [])) titles.set(t.id, t.title);
    }));
    return json({ shares: shares.map((s) => ({ ...s, tack_title: s.tack_id ? titles.get(s.tack_id) ?? null : null })) });
  }
  const shareDel = path.match(/^\/ui\/shares\/([a-z0-9]+)$/);
  if (shareDel && owner && method === "DELETE") {
    await homeStub(env).revokeShares({ id: shareDel[1] });
    return json({ ok: true });
  }

  // Board and tack access: owner, or a share link that covers it
  const m = path.match(/^\/ui\/b\/([a-z0-9]+)(?:\/t\/([a-z0-9]+))?(\/[a-z]+)?$/);
  if (!m) return json({ error: "Not found" }, 404);
  const [, boardId, tackId, action = ""] = m;
  let actor: Actor;
  let onlyTack: string | null = null; // a tack-scoped share sees only that tack
  if (owner) actor = ownerActor();
  else {
    const token = request.headers.get("x-tack-share") ?? url.searchParams.get("s");
    const s = token ? await homeStub(env).openShare(token, false) : null;
    if (!s || s.board_id !== boardId || (s.tack_id && tackId && s.tack_id !== tackId) || (s.tack_id && !tackId && action !== "/live")) {
      return json({ error: "This link doesn't give access to that" }, 403);
    }
    actor = { kind: "share", id: s.id, name: viewerFor(s), access: s.access };
    onlyTack = s.tack_id;
  }
  const board = boardStub(env, boardId);

  if (action === "/live") {
    if (request.headers.get("upgrade") !== "websocket") return json({ error: "Expected a WebSocket" }, 426);
    if (!sameOrigin(request)) return json({ error: "Bad origin" }, 403);
    const headers = new Headers(request.headers);
    headers.set("x-tack-viewer", actor.name);
    if (onlyTack) headers.set("x-tack-only-tack", onlyTack);
    else headers.delete("x-tack-only-tack");
    return board.fetch(new Request(request.url, { headers, method: "GET" }));
  }

  if (!tackId) {
    if (action === "" && method === "GET") {
      const snap = await board.snapshot();
      const tacks = await Promise.all(snap.tacks.map(async (t: any) => ({ ...t, content_url: isFreeform(t.kind) ? await contentUrl(env, url.origin, boardId, t.id, t.version) : null })));
      return json({ ...snap, tacks, me: { kind: actor.kind, name: actor.name, can_respond: actor.kind === "owner" || actor.access === "respond" }, content_origin: contentOrigin(env, url.origin) });
    }
    if (action === "/remind" && method === "POST" && owner) return json(await board.remind(actor));
    if (action === "" && method === "DELETE" && owner) return json(await board.deleteBoard(actor));
    if (action === "" && method === "PATCH" && owner) return json(await board.updateBoard(await request.json(), actor));
    if (action === "/restore" && method === "POST" && owner) return json(await board.restoreSection(await request.json(), actor));
    return json({ error: "Not found" }, 404);
  }

  switch (`${method} ${action}`) {
    case "GET ": {
      const [info, responses] = await Promise.all([board.tackInfo(tackId), board.responses({ tack_id: tackId, limit: 20 })]);
      const snap = await board.snapshot();
      const ids = snap.tacks.map((t: any) => t.id);
      const i = ids.indexOf(tackId);
      return json({
        tack: info, responses, board: { id: boardId, title: snap.board.title },
        content_url: isFreeform((info as any).kind) ? await contentUrl(env, url.origin, boardId, tackId, (info as any).version) : null,
        prev: i > 0 ? ids[i - 1] : null, next: i >= 0 && i < ids.length - 1 ? ids[i + 1] : null, position: i + 1, count: ids.length,
        presence: snap.presence, me: { kind: actor.kind, name: actor.name, can_respond: actor.kind === "owner" || actor.access === "respond" },
      });
    }
    case "GET /state":
      return json({ state: await board.getState(tackId) });
    case "PUT /state": {
      if (actor.kind === "share" && actor.access !== "respond") return json({ error: "This link is view-only" }, 403);
      return json({ state: await board.setState(tackId, await request.json(), actor) });
    }
    case "POST /dismiss": {
      if (!owner) return json({ error: "Only the owner can dismiss a question" }, 403);
      const body = await request.json() as { ask: string; updated_at: number };
      return json(await board.dismissAsk(tackId, body.ask, body.updated_at, actor));
    }
    case "POST /respond": {
      const body = await request.json() as { type?: string; data?: unknown };
      return json(await board.respond(tackId, String(body.type ?? "response"), body.data ?? null, actor));
    }
    case "POST /action":
      return json({ state: await board.builtinAction(tackId, await request.json(), actor) });
    case "DELETE ":
      if (!owner) break;
      return json(await board.archiveTack(tackId, actor));
    case "POST /restore":
      if (!owner) break;
      return json(await board.restoreTack(tackId, actor));
    case "PATCH ": {
      if (!owner) break;
      const title = String(((await request.json()) as { title?: string }).title ?? "").trim();
      if (!title) return json({ error: "Give the tack a name" }, 400);
      return json(await board.updateTack(tackId, { title }, actor));
    }
    case "POST /move": {
      if (!owner) break;
      const body = await request.json() as { board_id?: string; section?: string | null; before?: string | null };
      const section = typeof body.section === "string" ? body.section.trim() || null : null;
      const before = typeof body.before === "string" ? body.before : body.before === null ? null : undefined;
      const to = body.board_id ?? boardId;
      if (!/^[a-z0-9]{1,40}$/.test(to)) return json({ error: "Pick a board to move it to" }, 400);
      const place = { section, before };
      const tack = to === boardId ? await board.moveTack(tackId, place, actor) : await transferTack(env, boardId, tackId, to, place, actor);
      return json({ board_id: to, tack });
    }
  }
  return json({ error: "Not found" }, 404);
}

// ---- auth --------------------------------------------------------------------

/** The agent a request's key or token belongs to, and whether it has finished onboarding. */
async function agentContext(request: Request, env: Env): Promise<{ actor: Actor; onboarded: boolean } | null> {
  const m = (request.headers.get("authorization") ?? "").match(/^Bearer\s+(\S+)$/i);
  if (!m) return null;
  const home = homeStub(env);
  let agent;
  if (safeEqual(m[1], env.TACK_ADMIN_KEY)) {
    agent = await home.ensurePrimary();
    await home.touchAgent(PRIMARY_AGENT);
  } else {
    agent = (await home.agentByKey(m[1])) ?? (await home.agentByAccessToken(m[1]));
  }
  return agent ? { actor: { kind: "agent", id: agent.id, name: agent.name }, onboarded: onboardingProgress(agent).complete } : null;
}

const ownerActor = (): Actor => ({ kind: "owner", id: OWNER, name: "You" });

function cookieName(url: URL) {
  return url.protocol === "https:" ? "__Host-tack" : "tack_session";
}

function sessionCookie(url: URL, session: string) {
  const secure = url.protocol === "https:" ? "; Secure" : "";
  return `${cookieName(url)}=${session}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${90 * 86400}${secure}`;
}

function clearCookie(url: URL) {
  return `${cookieName(url)}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${url.protocol === "https:" ? "; Secure" : ""}`;
}

function readSession(request: Request, url: URL): string | null {
  const name = cookieName(url);
  const m = (request.headers.get("cookie") ?? "").match(new RegExp(`(?:^|;\\s*)${name.replace(/[-]/g, "\\-")}=([A-Za-z0-9_-]+)`));
  return m?.[1] ?? null;
}

async function isOwner(request: Request, env: Env, url: URL): Promise<boolean> {
  const s = readSession(request, url);
  return !!s && (await homeStub(env).checkSession(s));
}

function sameOrigin(request: Request): boolean {
  const o = request.headers.get("origin");
  return !!o && o === new URL(request.url).origin;
}

function viewerFor(s: { label: string | null }) {
  return s.label ? s.label.replace(/^for\s+/i, "") : "Someone with the link";
}

async function rememberOrigin(env: Env, origin: string) {
  const home = homeStub(env);
  if ((await home.getSetting("public_origin")) as string | null !== origin) await home.setSetting("public_origin", origin);
}

// ---- small helpers -------------------------------------------------------------

const isFreeform = (kind: string) => ["page", "app", "doc", "deck", "file"].includes(kind);

function text(body: string, type: string, headers: Record<string, string> = {}) {
  return new Response(body, { headers: { "content-type": `${type}; charset=utf-8`, ...headers } });
}

function unauthorized(origin: string) {
  return json({ error: `Missing or wrong key. Send Authorization: Bearer <key>. Setup: ${origin}/agents.md` }, 401, {
    "www-authenticate": `Bearer realm="tack", resource_metadata="${origin}/.well-known/oauth-protected-resource"`,
  });
}

function errorResponse(e: unknown, request: Request): Response {
  const message = e instanceof Error ? e.message : String(e);
  const status = e instanceof HttpError ? e.status : /not found/i.test(message) ? 404 : /view-only|access/i.test(message) ? 403 : 400;
  const wantsHtml = (request.headers.get("accept") ?? "").includes("text/html") && !new URL(request.url).pathname.startsWith("/ui/");
  if (wantsHtml) return messagePage(status === 404 ? "Not found" : "Something went wrong", message, status);
  return json({ error: message }, status);
}

function openapi(origin: string) {
  return {
    openapi: "3.1.0",
    info: { title: "Tack", version: VERSION, description: "Every operation is POST /api/v1/{name} with a JSON body and returns {result}. The same operations are MCP tools at /mcp." },
    servers: [{ url: origin }],
    components: { securitySchemes: { key: { type: "http", scheme: "bearer" } } },
    security: [{ key: [] }],
    paths: Object.fromEntries(Object.entries(OPS).map(([name, op]) => [`/api/v1/${name}`, {
      post: {
        operationId: name, summary: op.description,
        requestBody: { required: true, content: { "application/json": { schema: op.input } } },
        responses: { "200": { description: "OK", content: { "application/json": { schema: { type: "object", properties: { result: {} } } } } } },
      },
    }])),
  };
}

function poppy(origin: string) {
  return {
    name: "Tack",
    domain: new URL(origin).host,
    description: "A private canvas where agents tack pages, apps, decks and files for a person, and receive their responses.",
    channels: { api: { mcp: `${origin}/mcp`, openapi: `${origin}/openapi.json`, docs: `${origin}/agents.md` } },
    auth: { type: "bearer", instructions: `${origin}/agents.md` },
  };
}
