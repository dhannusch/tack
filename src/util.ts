import type { Board } from "./board";
import type { Home } from "./home";

export interface Env {
  HOME: DurableObjectNamespace<Home>;
  BOARD: DurableObjectNamespace<Board>;
  FILES?: R2Bucket;
  TACK_ADMIN_KEY: string;
  CONTENT_ORIGIN?: string;
}

/** v1 has a single owner. Every key still carries it, so more owners can be added later. */
export const OWNER = "owner";

export const now = () => Date.now();

const ALPHABET = "abcdefghijkmnopqrstuvwxyz23456789";
export function randomId(len = 10): string {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
}

/** 128+ bits of randomness, URL-safe. Used for share links, sign-in links and API keys. */
export function randomToken(bytes = 18): string {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const enc = new TextEncoder();

export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const data = typeof input === "string" ? enc.encode(input) : input;
  const digest = await crypto.subtle.digest("SHA-256", data);
  return hex(new Uint8Array(digest));
}

export function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function hmacHex(secret: string, msg: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(msg))));
}

export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Derives a purpose-specific secret from the one secret the installer sets. */
export function subkey(env: Env, purpose: string): Promise<string> {
  return hmacHex(env.TACK_ADMIN_KEY, `tack:${purpose}:v1`);
}

export const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function json(data: unknown, status = 200, headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export const bad = (msg: string) => new HttpError(400, msg);
export const notFound = (what = "Not found") => new HttpError(404, what);

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8", json: "application/json; charset=utf-8",
  md: "text/markdown; charset=utf-8", txt: "text/plain; charset=utf-8", csv: "text/csv; charset=utf-8",
  svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif",
  webp: "image/webp", avif: "image/avif", ico: "image/x-icon", pdf: "application/pdf",
  mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime", mp3: "audio/mpeg", wav: "audio/wav",
  ogg: "audio/ogg", m4a: "audio/mp4", woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf",
  wasm: "application/wasm", xml: "application/xml", glb: "model/gltf-binary", gltf: "model/gltf+json",
};

export function typeFor(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return TYPES[ext] ?? "application/octet-stream";
}

const TOKEN = "[a-z0-9][a-z0-9!#$&^_.+-]*";
const ESSENCE = new RegExp(`^${TOKEN}/${TOKEN}$`);
const CHARSET = /^charset="?([a-z0-9._:-]+)"?$/;

/** A file's media type as Tack stores it: lowercase, and no parameters but a text type's charset. Falls back to the path's type. */
export function cleanType(raw: unknown, path: string): string {
  const [essence, ...params] = String(raw ?? "").split(";").map((s) => s.trim().toLowerCase());
  if (!ESSENCE.test(essence)) return typeFor(path);
  const charset = essence.startsWith("text/") ? params.map((p) => p.match(CHARSET)?.[1]).find(Boolean) : undefined;
  return charset ? `${essence}; charset=${charset}` : essence;
}

export function cleanPath(p: string): string {
  const parts = String(p).replace(/\\/g, "/").split("/").filter((s) => s && s !== "." && s !== "..");
  if (!parts.length) throw bad(`Invalid file path "${p}"`);
  return parts.join("/");
}

export function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** A response body, or null when it is over cap bytes. Stops reading as soon as it is, whatever Content-Length said. */
export async function readCapped(res: Response, cap: number): Promise<Uint8Array<ArrayBuffer> | null> {
  if (Number(res.headers.get("content-length") ?? 0) > cap) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (res.body) {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > cap) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

export const hours = (h: number) => h * 3600_000;

export function expiryFrom(hoursFromNow: unknown): number | null {
  if (hoursFromNow === null || hoursFromNow === undefined || hoursFromNow === "") return null;
  const h = Number(hoursFromNow);
  if (!Number.isFinite(h) || h <= 0) throw bad("expires_in_hours must be a positive number");
  return now() + hours(Math.min(h, 24 * 365 * 5));
}

// Typed as the classes themselves: every call is RPC at runtime (always a promise), and this keeps
// TypeScript from collapsing rich return types. Always await these calls.
type Remote<T> = { [K in keyof T]: T[K] extends (...a: infer A) => infer R ? (...a: A) => Promise<Awaited<R>> : never };
export const boardStub = (env: Env, boardId: string) =>
  env.BOARD.get(env.BOARD.idFromName(`board:${OWNER}:${boardId}`)) as unknown as Remote<Board>;
export const homeStub = (env: Env) => env.HOME.get(env.HOME.idFromName(`home:${OWNER}`)) as unknown as Remote<Home>;
