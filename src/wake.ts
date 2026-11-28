import { type Env, homeStub, now } from "./util";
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
  if (!agent.wake_url) return { ok: false, error: "No webhook address" };
  const origin = ((await homeStub(env).getSetting("public_origin")) as string | null) ?? "";
  const n = responses.length;
  const text = `${n} new ${n === 1 ? "response" : "responses"} on ${board.title} in Tack. Call read_responses with board_id "${board.id}" to see ${n === 1 ? "it" : "them"} and act on ${n === 1 ? "it" : "them"}.`;
  const body = JSON.stringify({
    type: "tack.responses",
    text,
    message: text,
    board: { id: board.id, title: board.title, url: origin ? `${origin}/b/${board.id}` : undefined },
    responses: responses.map((r) => ({ id: r.id, tack_id: r.tack_id, tack: r.tack_title, type: r.type, data: r.data, from: r.from, at: new Date(r.created_at).toISOString() })),
    next: { tool: "read_responses", arguments: { board_id: board.id } },
  });
  const timestamp = Math.floor(now() / 1000).toString();
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "user-agent": "Tack-Webhooks/1",
    "webhook-id": messageId,
    "webhook-timestamp": timestamp,
  };
  if (agent.wake_secret) headers["webhook-signature"] = `v1,${await sign(agent.wake_secret, `${messageId}.${timestamp}.${body}`)}`;
  if (agent.wake_headers_json) {
    try {
      for (const [k, v] of Object.entries(JSON.parse(agent.wake_headers_json) as Record<string, string>)) {
        if (/^[a-z0-9-]+$/i.test(k) && typeof v === "string") headers[k.toLowerCase()] = v;
      }
    } catch { /* ignore malformed */ }
  }
  try {
    const res = await fetch(agent.wake_url, { method: "POST", headers, body, signal: AbortSignal.timeout(10_000) });
    if (res.ok) return { ok: true };
    return { ok: false, error: `The agent's service answered ${res.status}` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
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
