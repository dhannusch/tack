import { DurableObject } from "cloudflare:workers";
import { type Env, now, randomId, randomToken, sha256Hex, hours } from "./util";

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

export type WakeMethod = "webhook" | "email" | "checkin" | "none";

export interface Agent {
  id: string;
  name: string;
  connects_via: "mcp" | "api";
  wake_method: WakeMethod;
  wake_url: string | null;
  wake_headers_json: string | null; // extra headers the receiving service needs, e.g. its own bearer token
  wake_secret: string | null; // our signing secret, shared with the agent
  created_at: number;
  last_seen_at: number | null;
}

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
`;

export const PRIMARY_AGENT = "primary";

export class Home extends DurableObject<Env> {
  sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(SCHEMA);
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
      PRIMARY_AGENT, "Your agent", now(),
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
    return this.one<Agent>(
      "SELECT id, name, connects_via, wake_method, wake_url, wake_headers_json, wake_secret, created_at, last_seen_at FROM agents WHERE id = ?",
      id,
    );
  }

  listAgents(): Agent[] {
    return this.all<Agent>(
      "SELECT id, name, connects_via, wake_method, wake_url, wake_headers_json, wake_secret, created_at, last_seen_at FROM agents ORDER BY created_at",
    );
  }

  updateAgent(id: string, patch: Partial<Pick<Agent, "name" | "connects_via" | "wake_method" | "wake_url" | "wake_headers_json" | "wake_secret">>) {
    const fields = Object.entries(patch).filter(([, v]) => v !== undefined);
    if (!fields.length) return this.getAgent(id);
    this.sql.exec(
      `UPDATE agents SET ${fields.map(([k]) => `${k} = ?`).join(", ")} WHERE id = ?`,
      ...fields.map(([, v]) => v), id,
    );
    return this.getAgent(id);
  }

  deleteAgent(id: string) {
    if (id === PRIMARY_AGENT) throw new Error("The installing agent can't be removed. Rotate TACK_ADMIN_KEY instead.");
    this.sql.exec("DELETE FROM agents WHERE id = ?", id);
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

  /** Spends a one-time link and returns a new session token, or null. */
  async redeemSigninLink(token: string): Promise<string | null> {
    const hash = await sha256Hex(token);
    const link = this.one<{ expires_at: number; used_at: number | null }>("SELECT expires_at, used_at FROM signin_links WHERE token_hash = ?", hash);
    if (!link || link.used_at || link.expires_at < now()) return null;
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
