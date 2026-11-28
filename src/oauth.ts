import { type Env, json, homeStub, sha256Hex, safeEqual } from "./util";
import type { OAuthClient, TokenSet } from "./home";
import { messagePage, approvePage } from "./ui/pages";

// OAuth 2.1 for agents that connect over MCP: discovery documents, dynamic client registration,
// Client ID Metadata Documents, the owner's approval page, and the token endpoint.
// Storage lives in Home; everything here is parsing, checking and HTTP.

const AUTH_METHODS = ["none", "client_secret_post", "client_secret_basic"];
const PKCE_VALUE = /^[A-Za-z0-9._~-]{43,128}$/;
const AUTH_PARAMS = ["response_type", "client_id", "redirect_uri", "code_challenge", "code_challenge_method", "state", "resource"];
const METADATA_CAP = 64 * 1024;

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "authorization, content-type, mcp-protocol-version",
  "access-control-max-age": "86400",
};
const CORS_PATHS = new Set([
  "/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp",
  "/.well-known/oauth-authorization-server", "/oauth/register", "/oauth/token",
]);

export interface OwnerCheck {
  owner: () => Promise<boolean>;
  sameOrigin: boolean;
}

interface AuthRequest {
  client: OAuthClient;
  redirect_uri: string;
  code_challenge: string;
  state: string | null;
  resource: string | null;
}

type Params = Partial<Record<string, string>>;

export async function handleOAuth(request: Request, env: Env, url: URL, session: OwnerCheck): Promise<Response> {
  const origin = url.origin;
  if (request.method === "OPTIONS" && CORS_PATHS.has(url.pathname)) return new Response(null, { status: 204, headers: CORS });
  switch (`${request.method} ${url.pathname}`) {
    case "GET /.well-known/oauth-protected-resource":
    case "GET /.well-known/oauth-protected-resource/mcp":
      return json({ resource: `${origin}/mcp`, authorization_servers: [origin], bearer_methods_supported: ["header"] }, 200, CORS);
    case "GET /.well-known/oauth-authorization-server":
      return json(authorizationServer(origin), 200, CORS);
    case "POST /oauth/register":
      return register(request, env);
    case "GET /oauth/authorize":
      return showApproval(url, env, session);
    case "POST /oauth/authorize":
      return decide(request, env, origin, session);
    case "POST /oauth/token":
      return token(request, env);
  }
  return messagePage("Not found", "There's nothing here.", 404);
}

function authorizationServer(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: AUTH_METHODS,
    scopes_supported: ["tack"],
    authorization_response_iss_parameter_supported: true,
    client_id_metadata_document_supported: true,
  };
}

// ---- registration (RFC 7591) ---------------------------------------------------

async function register(request: Request, env: Env): Promise<Response> {
  const body = await request.json().catch(() => null);
  if (!isRecord(body)) return oauthError("invalid_client_metadata", "Send the client metadata as a JSON object.", 400);
  const redirectUris = redirectList(body.redirect_uris);
  if (!redirectUris) return oauthError("invalid_redirect_uri", "redirect_uris must list https URLs, or http URLs on localhost.", 400);
  const method = body.token_endpoint_auth_method ?? "client_secret_basic";
  if (typeof method !== "string" || !AUTH_METHODS.includes(method)) {
    return oauthError("invalid_client_metadata", `token_endpoint_auth_method must be one of ${AUTH_METHODS.join(", ")}.`, 400);
  }
  const name = clientName(body.client_name, redirectUris[0]);
  const client = await homeStub(env).registerClient(name, redirectUris, method !== "none");
  if (!client) return oauthError("invalid_client_metadata", "This Tack has too many registered apps.", 400);
  return json({
    client_id: client.client_id,
    client_name: name,
    redirect_uris: redirectUris,
    token_endpoint_auth_method: method,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    client_id_issued_at: Math.floor(client.created_at / 1000),
    ...(client.client_secret ? { client_secret: client.client_secret, client_secret_expires_at: 0 } : {}),
  }, 201, CORS);
}

/** A client_id that is an https URL names a Client ID Metadata Document. */
async function resolveClient(env: Env, clientId: string): Promise<OAuthClient | null> {
  return clientId.startsWith("https://") ? fetchClientMetadata(clientId) : homeStub(env).getClient(clientId);
}

async function fetchClientMetadata(clientId: string): Promise<OAuthClient | null> {
  const u = parseUrl(clientId);
  if (!u || u.pathname === "/" || u.search || u.username || u.password || clientId.includes("#")) return null;
  try {
    const res = await fetch(clientId, { headers: { accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(5000) });
    if (res.status !== 200) return null;
    const text = await readCapped(res, METADATA_CAP);
    const doc = text === null ? null : JSON.parse(text);
    if (!isRecord(doc) || doc.client_id !== clientId) return null;
    const redirectUris = redirectList(doc.redirect_uris);
    if (!redirectUris) return null;
    return { client_id: clientId, name: clientName(doc.client_name, clientId), redirect_uris: redirectUris, source: "metadata_url", secret_hash: null };
  } catch {
    return null;
  }
}

async function readCapped(res: Response, cap: number): Promise<string | null> {
  if (Number(res.headers.get("content-length") ?? 0) > cap || !res.body) return null;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > cap) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

function redirectList(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || !raw.length || raw.length > 10) return null;
  return raw.every((u) => typeof u === "string" && allowedRedirect(u)) ? raw : null;
}

function clientName(raw: unknown, fallbackUrl: string): string {
  const name = typeof raw === "string" ? raw.trim().slice(0, 60) : "";
  return name || new URL(fallbackUrl).hostname;
}

export function allowedRedirect(raw: string): boolean {
  const u = parseUrl(raw);
  if (!u || raw.includes("#") || u.username || u.password) return false;
  return u.protocol === "https:" || (u.protocol === "http:" && isLoopback(u.hostname));
}

/** Exact match, except that a loopback http redirect may use any port (RFC 8252). */
export function redirectMatches(registered: string, requested: string): boolean {
  if (registered === requested) return true;
  const a = parseUrl(registered);
  const b = parseUrl(requested);
  if (!a || !b || a.protocol !== "http:" || b.protocol !== "http:" || !isLoopback(a.hostname)) return false;
  a.port = "";
  b.port = "";
  return a.href === b.href;
}

const isLoopback = (host: string) => host === "localhost" || host === "127.0.0.1" || host === "[::1]";

// ---- authorization -------------------------------------------------------------

/** Problems with the client or redirect show a page. Anything later goes back to the client only if the owner approved it before, so Tack never redirects for a stranger. */
async function parseAuthRequest(p: URLSearchParams, env: Env, origin: string): Promise<AuthRequest | Response> {
  const clientId = p.get("client_id");
  const client = clientId ? await resolveClient(env, clientId) : null;
  if (!client) return messagePage("This app can't connect", "Tack doesn't know this app. Start connecting again from the app.", 400);
  const redirectUri = p.get("redirect_uri") ?? "";
  if (!client.redirect_uris.some((r) => redirectMatches(r, redirectUri))) {
    return messagePage("This app can't connect", "It asked to return to an address it didn't register.", 400);
  }
  const state = p.get("state");
  const fail = async (error: string, description: string) => (await homeStub(env).isApprovedClient(client.client_id))
    ? redirectTo(redirectUri, { error, error_description: description, state, iss: origin })
    : messagePage("This app can't connect", `Its request was wrong: ${description}. Start connecting again from the app.`, 400);
  if (p.get("response_type") !== "code") return fail("unsupported_response_type", "response_type must be code");
  const challenge = p.get("code_challenge") ?? "";
  if (!PKCE_VALUE.test(challenge)) return fail("invalid_request", "code_challenge is required");
  if (p.get("code_challenge_method") !== "S256") return fail("invalid_request", "code_challenge_method must be S256");
  const resource = p.get("resource");
  if (resource !== null && resource !== `${origin}/mcp`) return fail("invalid_target", `resource must be ${origin}/mcp`);
  return { client, redirect_uri: redirectUri, code_challenge: challenge, state, resource };
}

const signInFirst = () => messagePage("Sign in to Tack first", "Ask your agent for a sign-in link, open it, then reload this page.", 401);

async function showApproval(url: URL, env: Env, session: OwnerCheck): Promise<Response> {
  if (!(await session.owner())) return signInFirst();
  const req = await parseAuthRequest(url.searchParams, env, url.origin);
  if (req instanceof Response) return req;
  const fields = Object.fromEntries(AUTH_PARAMS.flatMap((k) => (url.searchParams.has(k) ? [[k, url.searchParams.get(k)!]] : [])));
  return approvePage({ name: req.client.name, returnHost: new URL(req.redirect_uri).host, fields });
}

async function decide(request: Request, env: Env, origin: string, session: OwnerCheck): Promise<Response> {
  if (!(await session.owner())) return signInFirst();
  if (!session.sameOrigin) return messagePage("This request didn't come from Tack", "Go back to the app and start connecting again.", 403);
  const form = new URLSearchParams(await request.text());
  const req = await parseAuthRequest(form, env, origin);
  if (req instanceof Response) return req;
  if (form.get("decision") !== "approve") return redirectTo(req.redirect_uri, { error: "access_denied", state: req.state, iss: origin });
  const code = await homeStub(env).authorizeClient(req.client, { redirect_uri: req.redirect_uri, code_challenge: req.code_challenge, resource: req.resource });
  return redirectTo(req.redirect_uri, { code, state: req.state, iss: origin });
}

function redirectTo(uri: string, params: Record<string, string | null>): Response {
  const u = new URL(uri);
  for (const [k, v] of Object.entries(params)) if (v !== null) u.searchParams.set(k, v);
  return new Response(null, { status: 303, headers: { location: u.href, "cache-control": "no-store" } });
}

// ---- token endpoint --------------------------------------------------------------

async function token(request: Request, env: Env): Promise<Response> {
  const p = await readParams(request);
  const basic = parseBasic(request.headers.get("authorization"));
  const clientId = basic?.id ?? p.client_id ?? null;
  const home = homeStub(env);
  if (clientId !== null) {
    const client = await home.getClient(clientId);
    const secret = basic?.secret ?? p.client_secret;
    const authenticated = !!client && (!client.secret_hash || (!!secret && safeEqual(await sha256Hex(secret), client.secret_hash)));
    if (!authenticated) return oauthError("invalid_client", "Unknown client, or wrong client secret.", 401, basic ? { "www-authenticate": 'Basic realm="tack"' } : {});
  }
  switch (p.grant_type) {
    case "authorization_code": {
      if (!clientId) return oauthError("invalid_request", "client_id is required.", 400);
      if (!p.code || !p.redirect_uri || !PKCE_VALUE.test(p.code_verifier ?? "")) {
        return oauthError("invalid_request", "code, redirect_uri and code_verifier are required.", 400);
      }
      const tokens = await home.exchangeCode(p.code, { client_id: clientId, redirect_uri: p.redirect_uri, code_challenge: await s256(p.code_verifier!) });
      return tokens ? tokenResponse(tokens) : oauthError("invalid_grant", "The code is wrong, expired or already used.", 400);
    }
    case "refresh_token": {
      if (!p.refresh_token) return oauthError("invalid_request", "refresh_token is required.", 400);
      const tokens = await home.refreshTokens(p.refresh_token, clientId);
      return tokens ? tokenResponse(tokens) : oauthError("invalid_grant", "The refresh token is wrong, expired or revoked.", 400);
    }
  }
  return oauthError("unsupported_grant_type", "grant_type must be authorization_code or refresh_token.", 400);
}

function tokenResponse(t: TokenSet): Response {
  return json({ access_token: t.access_token, token_type: "Bearer", expires_in: t.expires_in, refresh_token: t.refresh_token, scope: "tack" }, 200, { ...CORS, pragma: "no-cache" });
}

function oauthError(error: string, description: string, status: number, headers: Record<string, string> = {}): Response {
  return json({ error, error_description: description }, status, { ...CORS, ...headers });
}

/** Form-encoded per RFC 6749, with JSON accepted too. */
async function readParams(request: Request): Promise<Params> {
  const raw = await request.text();
  if (!(request.headers.get("content-type") ?? "").includes("json")) return Object.fromEntries(new URLSearchParams(raw));
  try {
    const body = JSON.parse(raw);
    return isRecord(body) ? Object.fromEntries(Object.entries(body).filter(([, v]) => typeof v === "string")) as Params : {};
  } catch {
    return {};
  }
}

function parseBasic(header: string | null): { id: string; secret: string } | null {
  const m = header?.match(/^Basic\s+(\S+)$/i);
  if (!m) return null;
  try {
    const decoded = atob(m[1]);
    const i = decoded.indexOf(":");
    const formDecode = (s: string) => decodeURIComponent(s.replace(/\+/g, " "));
    return i < 0 ? null : { id: formDecode(decoded.slice(0, i)), secret: formDecode(decoded.slice(i + 1)) };
  } catch {
    return null;
  }
}

/** PKCE S256: base64url(SHA-256(verifier)), no padding. */
export async function s256(verifier: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  return btoa(String.fromCharCode(...digest)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// ---- small helpers -------------------------------------------------------------

function parseUrl(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
