import { type Env, homeStub, now, bad, randomId } from "./util";
import type { Agent } from "./home";

// Waking an agent: a signed POST in the Standard Webhooks format (webhook-id, webhook-timestamp,
// webhook-signature). The message reads well even if the receiver passes on only the fact that it
// was triggered, not the body: it always says what to call next.

interface ResponseView {
  id: number;
  tack_id: string;
  tack_title?: string;
  type: string;
  data: unknown;
  from: string;
  created_at: number;
}

export async function deliverWake(
  env: Env,
  agent: Agent,
  board: { id: string; title: string },
  responses: ResponseView[],
  messageId: string,
): Promise<{ ok: boolean; error?: string }> {
  const origin = ((await homeStub(env).getSetting("public_origin")) as string | null) ?? "";
  const n = responses.length;
  const text = `${n} new ${n === 1 ? "response" : "responses"} on ${board.title} in Tack. Call read_responses with board_id "${board.id}" to see ${n === 1 ? "it" : "them"} and act on ${n === 1 ? "it" : "them"}.`;
  return post(agent, JSON.stringify({
    type: "tack.responses",
    text,
    message: text,
    board: { id: board.id, title: board.title, url: origin ? `${origin}/b/${board.id}` : undefined },
    responses: responses.map((r) => ({ id: r.id, tack_id: r.tack_id, tack: r.tack_title, type: r.type, data: r.data, from: r.from, at: new Date(r.created_at).toISOString() })),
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
  if (agent.wake_secret) headers["webhook-signature"] = `v1,${await sign(agent.wake_secret, `${messageId}.${timestamp}.${body}`)}`;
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

/** Header names for the browser, with values hidden: "Bearer ••••abcd". */
export function maskedWakeHeaders(json: string | null) {
  return Object.entries(wakeHeaders(json)).map(([name, value]) => {
    const [, scheme = "", secret = value] = value.match(/^(\S+\s+)(\S.*)$/) ?? [];
    return { name, value: `${scheme}••••${secret.length > 8 ? secret.slice(-4) : ""}` };
  });
}

/**
 * The owner's webhook form applied to an agent: a webhook (https only) with at most one extra header,
 * or "checks in". The form edits the first stored header; an empty value keeps the stored one. A new
 * signing secret is made only when the address changes.
 */
export function wakeSettings(agent: Agent, form: { method?: unknown; url?: unknown; header?: { name?: unknown; value?: unknown } | null }) {
  if (form?.method === "checkin") return { wake_method: "checkin" as const, wake_url: null, wake_headers_json: null, wake_secret: null };
  if (form?.method !== "webhook") throw bad("Choose Webhook or Checks in");
  const url = String(form.url ?? "").trim();
  let valid = false;
  try { valid = new URL(url).protocol === "https:"; } catch { /* not a URL */ }
  if (!valid) throw bad("The webhook address must be a full https:// address");
  const headers = wakeHeaders(agent.wake_headers_json);
  const [edited] = Object.keys(headers);
  const stored = edited === undefined ? undefined : headers[edited];
  if (edited !== undefined) delete headers[edited];
  const name = String(form.header?.name ?? "").trim(), value = String(form.header?.value ?? "").trim();
  if (value && !name) throw bad("Name the header, such as Authorization");
  if (name && !/^[a-z0-9-]+$/i.test(name)) throw bad("A header name has only letters, numbers and dashes");
  const kept = value || (name && edited?.toLowerCase() === name.toLowerCase() ? stored : "");
  if (name && kept) headers[name] = kept;
  const sameAddress = agent.wake_method === "webhook" && agent.wake_url === url && agent.wake_secret;
  return {
    wake_method: "webhook" as const, wake_url: url,
    wake_headers_json: Object.keys(headers).length ? JSON.stringify(headers) : null,
    wake_secret: sameAddress ? agent.wake_secret : newWebhookSecret(),
  };
}

/** Standard Webhooks: secret is "whsec_" + base64 key; signature is base64 HMAC-SHA256. */
async function sign(secret: string, payload: string): Promise<string> {
  const raw = secret.startsWith("whsec_") ? Uint8Array.from(atob(secret.slice(6)), (c) => c.charCodeAt(0)) : new TextEncoder().encode(secret);
  const key = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)));
  return btoa(String.fromCharCode(...sig));
}

export function newWebhookSecret(): string {
  const b = crypto.getRandomValues(new Uint8Array(24));
  return `whsec_${btoa(String.fromCharCode(...b))}`;
}
