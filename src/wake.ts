import { type Env, boardStub, homeStub, now, bad, randomId } from "./util";
import { type Agent, PRIMARY_AGENT } from "./home";

// Waking an agent: a POST signed every way a receiver might check it: Standard Webhooks
// (webhook-id, webhook-timestamp, webhook-signature) and GitHub (X-Hub-Signature-256). A key the
// owner pasted also goes out as Authorization: Bearer. The message reads well even if the receiver
// passes on only the fact that it was triggered, not the body: it always says what to call next.

interface ResponseView {
  id: number;
  tack_id: string;
  tack_title?: string;
  bot?: string | null;
  type: string;
  data: unknown;
  from: string;
  created_at: number;
}

/**
 * Wakes `hook` about responses for `agent`. They're the same agent unless agent borrows the webhook
 * its platform shares. When it borrows one, or the responses are on something one of its bots made,
 * the message says who it's for, so whoever is woken can pass it on.
 */
export async function deliverWake(
  env: Env,
  agent: Agent,
  hook: Agent,
  board: { id: string; title: string; bot?: string | null },
  responses: ResponseView[],
  messageId: string,
): Promise<{ ok: boolean; error?: string }> {
  const origin = ((await homeStub(env).getSetting("public_origin")) as string | null) ?? "";
  const n = responses.length;
  const them = n === 1 ? "it" : "them";
  const what = `${n} new ${n === 1 ? "response" : "responses"}`;
  const read = `call read_responses with board_id "${board.id}" to see ${them} and act on ${them}.`;
  const names = [...new Set(responses.map((r) => r.bot || board.bot || agent.name))];
  const forName = names.join(" and ");
  const passOn = hook.id !== agent.id || forName !== agent.name;
  const text = passOn
    ? `${what} for ${forName} on ${board.title} in Tack. If you're not ${forName}, pass this message to ${forName} and don't read ${them} yourself. ${forName}: ${read}`
    : `${what} on ${board.title} in Tack. ${read[0].toUpperCase()}${read.slice(1)}`;
  return post(hook, JSON.stringify({
    type: "tack.responses",
    text,
    message: text,
    for_agent: { id: agent.id, name: agent.name },
    bot: names.length === 1 && names[0] !== agent.name ? names[0] : undefined,
    note: passOn ? `This answer is for ${forName}. If you're not ${forName}, pass it to ${forName}.` : undefined,
    board: { id: board.id, title: board.title, url: origin ? `${origin}/b/${board.id}` : undefined },
    responses: responses.map((r) => ({ id: r.id, tack_id: r.tack_id, tack: r.tack_title, bot: r.bot ?? undefined, type: r.type, data: r.data, from: r.from, at: new Date(r.created_at).toISOString() })),
    next: { tool: "read_responses", arguments: { board_id: board.id } },
  }), messageId);
}

/** "Send a test" in Settings: the same signed POST, marked as a test, with nothing to act on. */
export function sendTestWake(agent: Agent) {
  const text = "A test from Tack, sent from Settings. There's nothing to do.";
  return post(agent, JSON.stringify({ type: "tack.test", test: true, text, message: text }), `test-${randomId(12)}`);
}

async function post(agent: Agent, body: string, messageId: string): Promise<{ ok: boolean; status?: number; error?: string }> {
  if (!agent.wake_url) return { ok: false, error: "No webhook address" };
  const timestamp = Math.floor(now() / 1000).toString();
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "user-agent": "Tack-Webhooks/1",
    "webhook-id": messageId,
    "webhook-timestamp": timestamp,
  };
  if (agent.wake_secret) Object.assign(headers, await signatures(agent.wake_secret, messageId, timestamp, body));
  if (agent.wake_secret && agent.wake_owner_key) headers.authorization = `Bearer ${agent.wake_secret}`;
  // Headers the agent or the owner set come last, so their own Authorization replaces the bearer.
  for (const [k, v] of Object.entries(wakeHeaders(agent.wake_headers_json))) headers[k.toLowerCase()] = v;
  try {
    const res = await fetch(agent.wake_url, { method: "POST", headers, body, signal: AbortSignal.timeout(10_000) });
    if (res.ok) return { ok: true, status: res.status };
    return { ok: false, status: res.status, error: `The agent's service answered ${res.status}` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Extra headers an agent's service needs, such as its own Authorization. Malformed entries are dropped. */
function wakeHeaders(json: string | null): Record<string, string> {
  let raw: unknown = null;
  try { raw = JSON.parse(json ?? "null"); } catch { /* treated as none */ }
  if (!raw || typeof raw !== "object") return {};
  return Object.fromEntries(Object.entries(raw).filter(([k, v]) => /^[a-z0-9-]+$/i.test(k) && typeof v === "string"));
}

const mask = (secret: string) => `••••${secret.length > 8 ? secret.slice(-4) : ""}`;

/** Header names for the browser, with values hidden: "Bearer ••••abcd". */
export function maskedWakeHeaders(json: string | null) {
  return Object.entries(wakeHeaders(json)).map(([name, value]) => {
    const [, scheme = "", secret = value] = value.match(/^(\S+\s+)(\S.*)$/) ?? [];
    return { name, value: `${scheme}${mask(secret)}` };
  });
}

/** The owner's key for the browser, hidden: "••••abcd". Null when Tack signs with its own secret. */
export const maskedWakeKey = (agent: Agent) => (agent.wake_owner_key && agent.wake_secret ? mask(agent.wake_secret) : null);

/**
 * The owner's webhook form applied to an agent: "checks in", or a webhook (https only) with the key
 * its service gave and at most one header of the owner's own. A pasted key signs each wake-up and
 * also goes out as a bearer token; an empty key keeps the stored secret, and Tack makes its own when
 * there is none. The form's header replaces the first stored one, and an empty value keeps that
 * header's stored value. A form without a header leaves the stored headers as they are.
 */
export function wakeSettings(agent: Agent, form: { method?: unknown; url?: unknown; key?: unknown; header?: { name?: unknown; value?: unknown } | null }, origin: string) {
  if (form?.method === "checkin") return { wake_method: "checkin" as const, wake_url: null, wake_headers_json: null, wake_secret: null, wake_owner_key: 0 as const, wake_shared: 0 as const };
  if (form?.method !== "webhook") throw bad("Choose Webhook or Checks in");
  const url = String(form.url ?? "").trim();
  if (!webhookAddressOk(url, origin)) throw bad("The webhook address must be a full https:// address");
  const key = pastedKey(form.key);
  const headers = form.header ? editHeader(agent.wake_headers_json, form.header) : wakeHeaders(agent.wake_headers_json);
  const secret = key ? { wake_secret: key, wake_owner_key: 1 as const }
    : agent.wake_secret ? { wake_secret: agent.wake_secret, wake_owner_key: agent.wake_owner_key }
    : { wake_secret: newWebhookSecret(), wake_owner_key: 0 as const };
  return { wake_method: "webhook" as const, wake_url: url, wake_headers_json: Object.keys(headers).length ? JSON.stringify(headers) : null, ...secret };
}

const LOCAL = ["localhost", "127.0.0.1", "[::1]"];

/**
 * A webhook is an https:// address. A Tack running on this computer for development may also wake
 * an http:// address on this computer, so a test can receive its wake-ups.
 */
export function webhookAddressOk(raw: unknown, origin: string): boolean {
  try {
    const url = new URL(String(raw ?? ""));
    return url.protocol === "https:" || (url.protocol === "http:" && LOCAL.includes(url.hostname) && LOCAL.includes(new URL(origin).hostname));
  } catch {
    return false;
  }
}

/** A pasted key, without the "Bearer " that's easy to copy along with it. */
function pastedKey(raw: unknown): string {
  const key = String(raw ?? "").trim().replace(/^(authorization:\s*)?bearer\s+/i, "");
  if (!key) return "";
  if (!/^[\x21-\x7e]{1,1000}$/.test(key)) throw bad("A key is one line of letters, numbers and symbols, with no spaces");
  if (key.startsWith("whsec_") && !base64Bytes(key.slice(6))?.length) throw bad("That key looks cut off. Copy it again from its service");
  return key;
}

function editHeader(json: string | null, header: { name?: unknown; value?: unknown }) {
  const headers = wakeHeaders(json);
  const [edited] = Object.keys(headers);
  const stored = edited === undefined ? undefined : headers[edited];
  if (edited !== undefined) delete headers[edited];
  const name = String(header.name ?? "").trim(), value = String(header.value ?? "").trim();
  if (value && !name) throw bad("Name the header, such as X-Api-Key");
  if (name && !/^[a-z0-9-]+$/i.test(name)) throw bad("A header name has only letters, numbers and dashes");
  const kept = value || (name && edited?.toLowerCase() === name.toLowerCase() ? stored : "");
  if (name && kept) headers[name] = kept;
  return headers;
}

/** The owner just set up a webhook: wake each agent it serves, on each of its boards, for what it hasn't had. */
export async function wakeUndelivered(env: Env, agentIds: string[]) {
  const boards = (await homeStub(env).listBoards()).filter((b) => agentIds.includes(b.agent_id ?? PRIMARY_AGENT));
  await Promise.all(boards.map((b) => boardStub(env, b.id).wakeUndelivered()));
}

/**
 * Standard Webhooks: "v1," + base64 HMAC-SHA256 of "id.timestamp.body". A "whsec_" secret is keyed
 * with its base64-decoded bytes, as the spec says. The spec doesn't cover a key without the prefix:
 * its reference library base64-decodes it, others use its bytes as they are, so such a key is signed
 * both ways, and receivers accept any one listed signature. GitHub: "sha256=" + hex HMAC-SHA256 of
 * the body, keyed with the secret as written.
 */
async function signatures(secret: string, id: string, timestamp: string, body: string) {
  const text = new TextEncoder().encode(secret);
  const keys = secret.startsWith("whsec_") ? [base64Bytes(secret.slice(6))!] : [text, base64Bytes(secret)].filter((k): k is Uint8Array => !!k?.length);
  const signed = await Promise.all(keys.map((k) => hmac(k, `${id}.${timestamp}.${body}`)));
  const github = await hmac(text, body);
  return {
    "webhook-signature": signed.map((sig) => `v1,${btoa(String.fromCharCode(...sig))}`).join(" "),
    "x-hub-signature-256": `sha256=${Array.from(github, (b) => b.toString(16).padStart(2, "0")).join("")}`,
  };
}

async function hmac(key: Uint8Array, payload: string): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(payload)));
}

function base64Bytes(s: string): Uint8Array | null {
  try { return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); } catch { return null; }
}

export function newWebhookSecret(): string {
  const b = crypto.getRandomValues(new Uint8Array(24));
  return `whsec_${btoa(String.fromCharCode(...b))}`;
}
