import { DurableObject } from "cloudflare:workers";
import { type Env, now, randomId, randomToken, sha256Hex, hours, safeEqual } from "./util";
import { type PlatformId, detectPlatform, sharesWake } from "./platforms";
import { type StepId, readOnboarding, onboardingProgress, nudgeText } from "./onboarding";

// One Home object per owner. It holds everything that is not inside a single board:
// the board index, agents, share links, sign-in links and sessions.

export interface BoardSummary {
  id: string;
  title: string;
  description: string | null;
  tack_count: number;
  needs_you: number;
  working: string | null; // what an agent is doing right now, if anything
  cover_json: string | null; // a few tack titles and kinds for the board cover
  agent_id: string | null;
  updated_at: number;
  expires_at: number | null;
  shared: number;
}

// needs_key: the agent sent its webhook address and the owner still has to paste the key. Wake-ups
// wait as they do for checkin until then.
export type WakeMethod = "webhook" | "needs_key" | "email" | "checkin" | "none";

export interface Agent {
  id: string;
  name: string;
  connects_via: "mcp" | "api";
  wake_method: WakeMethod;
  wake_url: string | null;
  wake_headers_json: string | null; // extra headers the receiving service needs, e.g. its own bearer token
  wake_secret: string | null; // signs each wake-up: Tack's own, shared with the agent, or the key the owner pasted
  wake_owner_key: 0 | 1; // 1 when wake_secret is the owner's key, which also goes out as Authorization: Bearer
  wake_shared: 0 | 1; // 1 when this webhook also wakes the other agents of its platform that have none of their own
  platform: PlatformId | null; // the product it runs in, from onboard or its MCP client's name
  client_name: string | null; // the MCP client's title or name, from initialize
  onboarding_json: string | null; // see OnboardingState in onboarding.ts
  created_at: number;
  last_seen_at: number | null;
}

export interface OAuthClient {
  client_id: string;
  name: string;
  redirect_uris: string[];
  source: "registered" | "metadata_url";
  secret_hash: string | null;
}

export interface TokenSet {
  access_token: string;
  refresh_token: string;
  expires_in: number; // seconds
}

interface OAuthCodeRow {
  client_id: string;
  redirect_uri: string;
  code_challenge: string;
  agent_id: string;
  expires_at: number;
  used_at: number | null;
}

interface OAuthTokenRow {
  agent_id: string;
  client_id: string;
  expires_at: number;
  revoked_at: number | null;
}

const ACCESS_TTL = hours(1);
const REFRESH_TTL = hours(24 * 90);
const CODE_TTL = 60_000;
const MAX_CLIENTS = 100;

export interface Share {
  id: string;
  board_id: string;
  tack_id: string | null;
  access: "view" | "respond";
  label: string | null;
  created_at: number;
  expires_at: number | null;
  last_opened_at: number | null;
  open_count: number;
  revoked_at: number | null;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS boards (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT, tack_count INTEGER NOT NULL DEFAULT 0,
  needs_you INTEGER NOT NULL DEFAULT 0, working TEXT, cover_json TEXT, agent_id TEXT,
  updated_at INTEGER NOT NULL, expires_at INTEGER, shared INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, key_hash TEXT UNIQUE, connects_via TEXT NOT NULL DEFAULT 'mcp',
  wake_method TEXT NOT NULL DEFAULT 'checkin', wake_url TEXT, wake_headers_json TEXT, wake_secret TEXT,
  created_at INTEGER NOT NULL, last_seen_at INTEGER);
CREATE TABLE IF NOT EXISTS shares (
  id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, board_id TEXT NOT NULL, tack_id TEXT,
  access TEXT NOT NULL, label TEXT, created_at INTEGER NOT NULL, expires_at INTEGER,
  last_opened_at INTEGER, open_count INTEGER NOT NULL DEFAULT 0, revoked_at INTEGER);
CREATE TABLE IF NOT EXISTS signin_links (token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL, used_at INTEGER);
CREATE TABLE IF NOT EXISTS sessions (id_hash TEXT PRIMARY KEY, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS oauth_clients (
  client_id TEXT PRIMARY KEY, secret_hash TEXT, name TEXT NOT NULL, redirect_uris TEXT NOT NULL,
  source TEXT NOT NULL, created_at INTEGER NOT NULL, approved_at INTEGER);
CREATE TABLE IF NOT EXISTS oauth_codes (
  code_hash TEXT PRIMARY KEY, client_id TEXT NOT NULL, redirect_uri TEXT NOT NULL, code_challenge TEXT NOT NULL,
  resource TEXT, agent_id TEXT NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER);
CREATE TABLE IF NOT EXISTS oauth_tokens (
  token_hash TEXT PRIMARY KEY, kind TEXT NOT NULL, agent_id TEXT NOT NULL, client_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL, revoked_at INTEGER);
CREATE INDEX IF NOT EXISTS oauth_tokens_agent ON oauth_tokens (agent_id);
`;

async function newTokenPair() {
  const access = `tack_at_${randomToken(32)}`;
  const refresh = `tack_rt_${randomToken(32)}`;
  return { access, refresh, accessHash: await sha256Hex(access), refreshHash: await sha256Hex(refresh) };
}

const AGENT_COLUMNS = "id, name, connects_via, wake_method, wake_url, wake_headers_json, wake_secret, wake_owner_key, wake_shared, platform, client_name, onboarding_json, created_at, last_seen_at";
const NUDGE_EVERY = 15 * 60_000; // an agent that hasn't finished onboarding hears about it at most this often

/**
 * The agent whose webhook wakes this one, or null when nothing does. Its own webhook comes first.
 * An agent that asked not to be woken ("none") isn't. Any other agent of a known platform is woken
 * through the webhook shared for that platform, if there is one.
 */
export function wakeHook(agent: Agent, agents: Agent[]): Agent | null {
  if (agent.wake_method === "webhook") return agent.wake_url ? agent : null;
  if (agent.wake_method === "none") return null;
  const shared = sharedWake(agents, agent.platform);
  return shared && shared.id !== agent.id ? shared : null;
}

/** The agent whose webhook is shared with the rest of its platform. */
export function sharedWake(agents: Agent[], platform: string | null): Agent | null {
  if (!sharesWake(platform)) return null;
  return agents.find((a) => a.platform === platform && a.wake_shared && a.wake_method === "webhook" && a.wake_url) ?? null;
}

export const PRIMARY_AGENT = "primary";
/** The installing agent's name until it gives one, or the person renames it. */
export const DEFAULT_AGENT_NAME = "Your agent";

export class Home extends DurableObject<Env> {
  sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(SCHEMA);
    const agentColumns = this.sql.exec("PRAGMA table_info(agents)").toArray().map((c) => c.name);
    if (!agentColumns.includes("oauth_client_id")) this.sql.exec("ALTER TABLE agents ADD COLUMN oauth_client_id TEXT");
    if (!agentColumns.includes("wake_owner_key")) this.sql.exec("ALTER TABLE agents ADD COLUMN wake_owner_key INTEGER NOT NULL DEFAULT 0");
    if (!agentColumns.includes("wake_shared")) this.sql.exec("ALTER TABLE agents ADD COLUMN wake_shared INTEGER NOT NULL DEFAULT 0");
    if (!agentColumns.includes("platform")) this.sql.exec("ALTER TABLE agents ADD COLUMN platform TEXT");
    if (!agentColumns.includes("client_name")) this.sql.exec("ALTER TABLE agents ADD COLUMN client_name TEXT");
    if (!agentColumns.includes("onboarding_json")) this.sql.exec("ALTER TABLE agents ADD COLUMN onboarding_json TEXT");
  }

  private one<T>(query: string, ...args: unknown[]): T | null {
    const rows = this.sql.exec(query, ...args).toArray();
    return (rows[0] as T) ?? null;
  }

  private all<T>(query: string, ...args: unknown[]): T[] {
    return this.sql.exec(query, ...args).toArray() as T[];
  }

  // ---- boards ----------------------------------------------------------------

  upsertBoard(s: BoardSummary) {
    this.sql.exec(
      `INSERT INTO boards (id, title, description, tack_count, needs_you, working, cover_json, agent_id, updated_at, expires_at, shared)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
       ON CONFLICT(id) DO UPDATE SET title=excluded.title, description=excluded.description, tack_count=excluded.tack_count,
         needs_you=excluded.needs_you, working=excluded.working, cover_json=excluded.cover_json, agent_id=excluded.agent_id,
         updated_at=excluded.updated_at, expires_at=excluded.expires_at`,
      s.id, s.title, s.description, s.tack_count, s.needs_you, s.working, s.cover_json, s.agent_id, s.updated_at, s.expires_at,
    );
  }

  removeBoard(id: string) {
    this.sql.exec("DELETE FROM boards WHERE id = ?", id);
    this.sql.exec("UPDATE shares SET revoked_at = ? WHERE board_id = ? AND revoked_at IS NULL", now(), id);
  }

  listBoards(): BoardSummary[] {
    return this.all<BoardSummary>(
      "SELECT * FROM boards WHERE expires_at IS NULL OR expires_at > ? ORDER BY needs_you DESC, updated_at DESC",
      now(),
    );
  }

  getBoard(id: string): BoardSummary | null {
    return this.one<BoardSummary>("SELECT * FROM boards WHERE id = ?", id);
  }

  /** Boards whose expiry has passed, for the cleanup cron. */
  expiredBoards(): string[] {
    return this.all<{ id: string }>("SELECT id FROM boards WHERE expires_at IS NOT NULL AND expires_at <= ?", now()).map((r) => r.id);
  }

  // ---- agents ----------------------------------------------------------------

  /** The installing agent authenticates with TACK_ADMIN_KEY; this gives it a row. */
  ensurePrimary(): Agent {
    const existing = this.getAgent(PRIMARY_AGENT);
    if (existing) return existing;
    this.sql.exec(
      "INSERT INTO agents (id, name, key_hash, connects_via, wake_method, created_at) VALUES (?, ?, NULL, 'mcp', 'checkin', ?)",
      PRIMARY_AGENT, DEFAULT_AGENT_NAME, now(),
    );
    return this.getAgent(PRIMARY_AGENT)!;
  }

  async createAgent(name: string, connectsVia: "mcp" | "api" = "mcp"): Promise<{ agent: Agent; key: string }> {
    const id = randomId(8);
    const key = `tack_${randomToken(24)}`;
    this.sql.exec(
      "INSERT INTO agents (id, name, key_hash, connects_via, wake_method, created_at) VALUES (?, ?, ?, ?, 'checkin', ?)",
      id, name.slice(0, 60) || "Agent", await sha256Hex(key), connectsVia, now(),
    );
    return { agent: this.getAgent(id)!, key };
  }

  async agentByKey(key: string): Promise<Agent | null> {
    const agent = this.one<Agent>("SELECT * FROM agents WHERE key_hash = ?", await sha256Hex(key));
    if (agent) this.sql.exec("UPDATE agents SET last_seen_at = ? WHERE id = ?", now(), agent.id);
    return agent;
  }

  touchAgent(id: string) {
    this.sql.exec("UPDATE agents SET last_seen_at = ? WHERE id = ?", now(), id);
  }

  getAgent(id: string): Agent | null {
    return this.one<Agent>(`SELECT ${AGENT_COLUMNS} FROM agents WHERE id = ?`, id);
  }

  listAgents(): Agent[] {
    return this.all<Agent>(`SELECT ${AGENT_COLUMNS} FROM agents ORDER BY created_at`);
  }

  updateAgent(id: string, patch: Partial<Pick<Agent, "name" | "connects_via" | "wake_method" | "wake_url" | "wake_headers_json" | "wake_secret" | "wake_owner_key" | "wake_shared" | "platform">>) {
    const fields = Object.entries(patch).filter(([, v]) => v !== undefined);
    if (!fields.length) return this.getAgent(id);
    this.sql.exec(
      `UPDATE agents SET ${fields.map(([k]) => `${k} = ?`).join(", ")} WHERE id = ?`,
      ...fields.map(([, v]) => v), id,
    );
    return this.getAgent(id);
  }

  /**
   * An MCP client said who it is. Tack keeps the name, works out the product from it if it doesn't
   * know yet, and names the agent after it until someone gives it a name.
   */
  noteClient(id: string, client: string) {
    const agent = this.getAgent(id);
    if (!agent || !client) return;
    const detected = detectPlatform([client]);
    const platform = (!agent.platform || agent.platform === "generic") && detected !== "generic" ? detected : agent.platform;
    this.sql.exec("UPDATE agents SET client_name = ?, platform = ?, name = ? WHERE id = ?",
      client, platform, agent.name === DEFAULT_AGENT_NAME ? client : agent.name, id);
  }

  /** Who to wake for this agent: the agent, and the agent whose webhook to call (itself, the shared one, or none). */
  wakeTarget(id: string): { agent: Agent | null; hook: Agent | null } {
    const agents = this.listAgents();
    const agent = agents.find((a) => a.id === id) ?? null;
    return { agent, hook: agent && wakeHook(agent, agents) };
  }

  /** Shares this agent's webhook with the other agents of its platform, or stops. One webhook per platform. */
  setWakeShared(id: string, on: boolean) {
    const agent = this.getAgent(id);
    if (!agent) return;
    if (on) this.sql.exec("UPDATE agents SET wake_shared = 0 WHERE platform = ? AND id != ?", agent.platform, id);
    this.sql.exec("UPDATE agents SET wake_shared = ? WHERE id = ?", on ? 1 : 0, id);
  }

  /** Records a step's answer, or that the person skipped the rest. Read and written in one go. */
  updateOnboarding(id: string, change: { step: StepId; status: "done" | "skipped"; answer: string } | { skip_rest: true }) {
    const agent = this.getAgent(id);
    if (!agent) return null;
    const state = readOnboarding(agent.onboarding_json);
    if ("skip_rest" in change) state.skipped_at = now();
    else state.steps[change.step] = { status: change.status, answer: change.answer, at: now() };
    this.sql.exec("UPDATE agents SET onboarding_json = ? WHERE id = ?", JSON.stringify(state), id);
    return this.getAgent(id);
  }

  /** A short reminder to finish onboarding, at most every 15 minutes, until it's done or skipped. */
  claimNudge(id: string): string | null {
    const agent = this.getAgent(id);
    if (!agent) return null;
    const progress = onboardingProgress(agent);
    const state = readOnboarding(agent.onboarding_json);
    if (progress.complete || (state.nudged_at && now() - state.nudged_at < NUDGE_EVERY)) return null;
    state.nudged_at = now();
    this.sql.exec("UPDATE agents SET onboarding_json = ? WHERE id = ?", JSON.stringify(state), id);
    return nudgeText(progress);
  }

  deleteAgent(id: string) {
    if (id === PRIMARY_AGENT) throw new Error("The installing agent can't be removed. Rotate TACK_ADMIN_KEY instead.");
    this.sql.exec("DELETE FROM agents WHERE id = ?", id);
    this.sql.exec("DELETE FROM oauth_codes WHERE agent_id = ?", id);
    this.revokeAgentTokens(id);
  }

  // ---- OAuth -------------------------------------------------------------------
  // Hashes are computed before any query, so each method's reads and writes run with no await between them.

  /** Returns null when the client cap is reached. */
  async registerClient(name: string, redirectUris: string[], withSecret: boolean) {
    const clientId = randomToken(18);
    const secret = withSecret ? randomToken(32) : null;
    const secretHash = secret ? await sha256Hex(secret) : null;
    const createdAt = now();
    this.sql.exec("DELETE FROM oauth_clients WHERE approved_at IS NULL AND created_at < ?", createdAt - hours(24 * 7));
    if (this.one<{ n: number }>("SELECT COUNT(*) AS n FROM oauth_clients")!.n >= MAX_CLIENTS) return null;
    this.sql.exec(
      "INSERT INTO oauth_clients (client_id, secret_hash, name, redirect_uris, source, created_at) VALUES (?, ?, ?, ?, 'registered', ?)",
      clientId, secretHash, name, JSON.stringify(redirectUris), createdAt,
    );
    return { client_id: clientId, client_secret: secret, created_at: createdAt };
  }

  getClient(clientId: string): OAuthClient | null {
    const row = this.one<Omit<OAuthClient, "redirect_uris"> & { redirect_uris: string }>(
      "SELECT client_id, name, redirect_uris, source, secret_hash FROM oauth_clients WHERE client_id = ?",
      clientId,
    );
    return row && { ...row, redirect_uris: JSON.parse(row.redirect_uris) };
  }

  isApprovedClient(clientId: string): boolean {
    return !!this.one<{ approved_at: number | null }>("SELECT approved_at FROM oauth_clients WHERE client_id = ?", clientId)?.approved_at;
  }

  /** The owner approved this client: record it, give it an agent, and issue a one-time code. */
  async authorizeClient(client: OAuthClient, request: { redirect_uri: string; code_challenge: string; resource: string | null }): Promise<string> {
    const code = randomToken(32);
    const codeHash = await sha256Hex(code);
    const t = now();
    this.sql.exec(
      `INSERT INTO oauth_clients (client_id, secret_hash, name, redirect_uris, source, created_at, approved_at) VALUES (?, NULL, ?, ?, ?, ?, ?)
       ON CONFLICT(client_id) DO UPDATE SET name = excluded.name, redirect_uris = excluded.redirect_uris,
         approved_at = COALESCE(oauth_clients.approved_at, excluded.approved_at)`,
      client.client_id, client.name, JSON.stringify(client.redirect_uris), client.source, t, t,
    );
    let agentId = this.one<{ id: string }>("SELECT id FROM agents WHERE oauth_client_id = ?", client.client_id)?.id;
    if (!agentId) {
      agentId = randomId(8);
      this.sql.exec(
        "INSERT INTO agents (id, name, key_hash, connects_via, wake_method, created_at, oauth_client_id) VALUES (?, ?, NULL, 'mcp', 'checkin', ?, ?)",
        agentId, client.name.slice(0, 60) || "Agent", t, client.client_id,
      );
    }
    this.sql.exec("DELETE FROM oauth_codes WHERE expires_at < ?", t - hours(1));
    this.sql.exec(
      "INSERT INTO oauth_codes (code_hash, client_id, redirect_uri, code_challenge, resource, agent_id, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      codeHash, client.client_id, request.redirect_uri, request.code_challenge, request.resource, agentId, t + CODE_TTL,
    );
    return code;
  }

  /** Spends a code. A second use revokes every token of that agent. */
  async exchangeCode(code: string, check: { client_id: string; redirect_uri: string; code_challenge: string }): Promise<TokenSet | null> {
    const codeHash = await sha256Hex(code);
    const pair = await newTokenPair();
    const row = this.one<OAuthCodeRow>("SELECT * FROM oauth_codes WHERE code_hash = ?", codeHash);
    if (!row) return null;
    if (row.used_at) {
      this.revokeAgentTokens(row.agent_id);
      return null;
    }
    this.sql.exec("UPDATE oauth_codes SET used_at = ? WHERE code_hash = ?", now(), codeHash);
    const valid = row.expires_at > now() && row.client_id === check.client_id && row.redirect_uri === check.redirect_uri
      && safeEqual(row.code_challenge, check.code_challenge) && !!this.getAgent(row.agent_id);
    return valid ? this.storeTokens(pair, row.agent_id, row.client_id) : null;
  }

  /**
   * Rotates a refresh token. Reusing a rotated token revokes every token of that agent.
   * With no clientId, only a client without a secret may refresh.
   */
  async refreshTokens(refreshToken: string, clientId: string | null): Promise<TokenSet | null> {
    const tokenHash = await sha256Hex(refreshToken);
    const pair = await newTokenPair();
    const row = this.one<OAuthTokenRow>("SELECT * FROM oauth_tokens WHERE token_hash = ? AND kind = 'refresh'", tokenHash);
    if (!row) return null;
    if (row.revoked_at) {
      this.revokeAgentTokens(row.agent_id);
      return null;
    }
    const clientOk = clientId ? row.client_id === clientId : !this.getClient(row.client_id)?.secret_hash;
    if (row.expires_at <= now() || !clientOk) return null;
    this.sql.exec("UPDATE oauth_tokens SET revoked_at = ? WHERE token_hash = ?", now(), tokenHash);
    return this.storeTokens(pair, row.agent_id, row.client_id);
  }

  async agentByAccessToken(token: string): Promise<Agent | null> {
    const row = this.one<{ agent_id: string }>(
      "SELECT agent_id FROM oauth_tokens WHERE token_hash = ? AND kind = 'access' AND revoked_at IS NULL AND expires_at > ?",
      await sha256Hex(token), now(),
    );
    const agent = row && this.getAgent(row.agent_id);
    if (agent) this.touchAgent(agent.id);
    return agent;
  }

  private storeTokens(pair: Awaited<ReturnType<typeof newTokenPair>>, agentId: string, clientId: string): TokenSet {
    const t = now();
    this.sql.exec("DELETE FROM oauth_tokens WHERE expires_at < ?", t);
    this.sql.exec(
      "INSERT INTO oauth_tokens (token_hash, kind, agent_id, client_id, expires_at) VALUES (?, 'access', ?, ?, ?), (?, 'refresh', ?, ?, ?)",
      pair.accessHash, agentId, clientId, t + ACCESS_TTL, pair.refreshHash, agentId, clientId, t + REFRESH_TTL,
    );
    return { access_token: pair.access, refresh_token: pair.refresh, expires_in: ACCESS_TTL / 1000 };
  }

  private revokeAgentTokens(agentId: string) {
    this.sql.exec("UPDATE oauth_tokens SET revoked_at = ? WHERE agent_id = ? AND revoked_at IS NULL", now(), agentId);
  }

  // ---- shares ----------------------------------------------------------------

  async createShare(input: { board_id: string; tack_id: string | null; access: "view" | "respond"; label: string | null; expires_at: number | null }) {
    const id = randomId(8);
    const token = randomToken(16);
    this.sql.exec(
      "INSERT INTO shares (id, token_hash, board_id, tack_id, access, label, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      id, await sha256Hex(token), input.board_id, input.tack_id, input.access, input.label, now(), input.expires_at,
    );
    this.sql.exec("UPDATE boards SET shared = 1 WHERE id = ?", input.board_id);
    return { share: this.one<Share>("SELECT * FROM shares WHERE id = ?", id)!, token };
  }

  /** Looks up a share link and records that it was opened. */
  async openShare(token: string, record = true): Promise<Share | null> {
    const share = this.one<Share & { token_hash: string }>("SELECT * FROM shares WHERE token_hash = ?", await sha256Hex(token));
    if (!share || share.revoked_at || (share.expires_at && share.expires_at < now())) return null;
    if (record) this.sql.exec("UPDATE shares SET last_opened_at = ?, open_count = open_count + 1 WHERE id = ?", now(), share.id);
    const { token_hash: _, ...rest } = share;
    return rest;
  }

  listShares(boardId?: string): Share[] {
    const q = `SELECT id, board_id, tack_id, access, label, created_at, expires_at, last_opened_at, open_count, revoked_at
               FROM shares WHERE revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?) ${boardId ? "AND board_id = ?" : ""}
               ORDER BY created_at DESC`;
    return boardId ? this.all<Share>(q, now(), boardId) : this.all<Share>(q, now());
  }

  revokeShares(filter: { id?: string; board_id?: string; tack_id?: string }) {
    if (filter.id) this.sql.exec("UPDATE shares SET revoked_at = ? WHERE id = ?", now(), filter.id);
    else if (filter.tack_id) this.sql.exec("UPDATE shares SET revoked_at = ? WHERE tack_id = ? AND revoked_at IS NULL", now(), filter.tack_id);
    else if (filter.board_id) this.sql.exec("UPDATE shares SET revoked_at = ? WHERE board_id = ? AND revoked_at IS NULL", now(), filter.board_id);
    this.refreshShared();
  }

  /** A tack moved to another board takes its own share links along. */
  moveTackShares(tackId: string, boardId: string) {
    this.sql.exec("UPDATE shares SET board_id = ? WHERE tack_id = ?", boardId, tackId);
    this.refreshShared();
  }

  private refreshShared() {
    const live = this.all<{ board_id: string }>("SELECT DISTINCT board_id FROM shares WHERE revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)", now());
    const set = new Set(live.map((r) => r.board_id));
    for (const b of this.all<{ id: string }>("SELECT id FROM boards")) this.sql.exec("UPDATE boards SET shared = ? WHERE id = ?", set.has(b.id) ? 1 : 0, b.id);
  }

  // ---- sign-in -----------------------------------------------------------------

  async createSigninLink(ttlMinutes = 30): Promise<string> {
    const token = randomToken(24);
    this.sql.exec("INSERT INTO signin_links (token_hash, expires_at) VALUES (?, ?)", await sha256Hex(token), now() + ttlMinutes * 60_000);
    return token;
  }

  private signinLinkLive(hash: string): boolean {
    const link = this.one<{ expires_at: number; used_at: number | null }>("SELECT expires_at, used_at FROM signin_links WHERE token_hash = ?", hash);
    return !!link && !link.used_at && link.expires_at >= now();
  }

  /** Whether a link would still sign in, without spending it. */
  async peekSigninLink(token: string): Promise<boolean> {
    return this.signinLinkLive(await sha256Hex(token));
  }

  /** Spends a one-time link and returns a new session token, or null. */
  async redeemSigninLink(token: string): Promise<string | null> {
    const hash = await sha256Hex(token);
    if (!this.signinLinkLive(hash)) return null;
    this.sql.exec("UPDATE signin_links SET used_at = ? WHERE token_hash = ?", now(), hash);
    const session = randomToken(32);
    this.sql.exec("INSERT INTO sessions (id_hash, created_at, expires_at) VALUES (?, ?, ?)", await sha256Hex(session), now(), now() + hours(24 * 90));
    this.sql.exec("DELETE FROM signin_links WHERE expires_at < ?", now() - hours(24));
    return session;
  }

  async checkSession(session: string): Promise<boolean> {
    const row = this.one<{ expires_at: number }>("SELECT expires_at FROM sessions WHERE id_hash = ?", await sha256Hex(session));
    return !!row && row.expires_at > now();
  }

  async endSession(session: string) {
    this.sql.exec("DELETE FROM sessions WHERE id_hash = ?", await sha256Hex(session));
  }

  // ---- settings ----------------------------------------------------------------

  getSetting<T>(key: string): T | null {
    const row = this.one<{ value: string }>("SELECT value FROM settings WHERE key = ?", key);
    return row ? (JSON.parse(row.value) as T) : null;
  }

  setSetting(key: string, value: unknown) {
    this.sql.exec("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)", key, JSON.stringify(value));
  }
}
