import { DurableObject } from "cloudflare:workers";
import { type Env, now, randomId, sha256Hex, bad, notFound, cleanPath, cleanType, b64ToBytes, expiryFrom, boardStub, homeStub, hours } from "./util";
import { PRIMARY_AGENT, type BoardSummary } from "./home";
import { deliverWake } from "./wake";

// One Board object per board. It owns the board's tacks, their versions and files, shared state,
// responses, activity, live connections, and the queue of wake-ups for agents.

export const BOARD_VIEWS = ["cards", "list", "kanban", "table"];
export type Kind = "page" | "app" | "doc" | "deck" | "file" | "note" | "checklist" | "poll" | "link";
export const FREEFORM: Kind[] = ["page", "app", "doc", "deck", "file"];
export const KINDS: Kind[] = ["page", "app", "doc", "deck", "file", "note", "checklist", "poll", "link"];

export interface Actor {
  kind: "agent" | "owner" | "share";
  id: string;
  name: string;
  access?: "view" | "respond";
}

export interface FileInput {
  path: string;
  content: string;
  encoding?: "utf8" | "base64";
  type?: string;
}

export interface CardInput {
  summary?: string | null;
  ask?: string | null;
  ask_label?: string | null;
}

export interface TackInput {
  kind?: Kind;
  title?: string;
  section?: string | null;
  content?: string;
  files?: FileInput[];
  remove_paths?: string[];
  replace_all_files?: boolean;
  entry?: string;
  data?: Record<string, unknown>;
  card?: CardInput;
  expires_in_hours?: number | null;
  note?: string;
  bot?: string | null;
}

interface FileRef {
  hash: string;
  type: string;
  size: number;
}

/** A tack with its history, state and responses, as it travels to another board. File bodies follow one by one. */
export interface TackExport {
  tack: TackRow;
  versions: { version: number; files_json: string; note: string | null; created_by: string; created_at: number }[];
  state: { key: string; value: string; updated_by: string | null; updated_at: number }[];
  responses: Omit<ResponseRow, "id" | "tack_id">[];
  blobs: { hash: string; size: number; in_r2: number }[];
}

export interface TackRow {
  id: string;
  section: string | null;
  position: number;
  kind: Kind;
  title: string;
  entry: string;
  version: number;
  data_json: string | null;
  status_text: string | null;
  status_at: number | null;
  status_by: string | null;
  card_summary: string | null;
  card_ask: string | null;
  card_ask_label: string | null;
  card_ask_open: number;
  bot: string | null; // which of an agent's bots made it, when several share one connection
  created_by: string;
  created_at: number;
  updated_at: number;
  expires_at: number | null;
  archived_at: number | null;
}

export interface ResponseRow {
  id: number;
  tack_id: string;
  type: string;
  data_json: string;
  from_viewer: string;
  created_at: number;
  delivered_at: number | null;
  delivery_note: string | null;
  picked_up_at: number | null;
  picked_up_by: string | null;
  reply_text: string | null;
  reply_at: number | null;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS tacks (
  id TEXT PRIMARY KEY, section TEXT, position REAL NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL,
  entry TEXT NOT NULL DEFAULT 'index.html', version INTEGER NOT NULL DEFAULT 0, data_json TEXT,
  status_text TEXT, status_at INTEGER, status_by TEXT,
  card_summary TEXT, card_ask TEXT, card_ask_label TEXT, card_ask_open INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, expires_at INTEGER, archived_at INTEGER);
CREATE TABLE IF NOT EXISTS versions (
  tack_id TEXT NOT NULL, version INTEGER NOT NULL, files_json TEXT NOT NULL, note TEXT,
  created_by TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (tack_id, version));
CREATE TABLE IF NOT EXISTS blobs (hash TEXT PRIMARY KEY, body BLOB, size INTEGER NOT NULL, in_r2 INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS state (
  tack_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, updated_by TEXT, updated_at INTEGER NOT NULL,
  PRIMARY KEY (tack_id, key));
CREATE TABLE IF NOT EXISTS responses (
  id INTEGER PRIMARY KEY AUTOINCREMENT, tack_id TEXT NOT NULL, type TEXT NOT NULL, data_json TEXT NOT NULL,
  from_viewer TEXT NOT NULL, created_at INTEGER NOT NULL, delivered_at INTEGER, delivery_note TEXT,
  picked_up_at INTEGER, picked_up_by TEXT, reply_text TEXT, reply_at INTEGER);
CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT NOT NULL, verb TEXT NOT NULL, tack_id TEXT, detail TEXT, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS deliveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT, agent_id TEXT NOT NULL, response_ids TEXT NOT NULL, method TEXT NOT NULL,
  status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL, last_error TEXT,
  created_at INTEGER NOT NULL, delivered_at INTEGER);
`;

const MAX_INLINE = 1_900_000; // a SQLite row in a Durable Object tops out at 2 MB
const BATCH_MS = 20_000; // responses within 20 seconds wake the agent once
const WORKING_MS = 90_000; // how long "Grok is working" lingers after the agent's last write
const RETRY_MS = [30_000, 120_000, 600_000, 1_800_000, 3_600_000, 4 * 3_600_000, 8 * 3_600_000]; // about 24 hours in total

export class Board extends DurableObject<Env> {
  sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(SCHEMA);
    const tackColumns = this.sql.exec("PRAGMA table_info(tacks)").toArray().map((c) => c.name);
    if (!tackColumns.includes("bot")) this.sql.exec("ALTER TABLE tacks ADD COLUMN bot TEXT");
  }

  // ---- helpers ---------------------------------------------------------------

  private one<T>(q: string, ...args: unknown[]): T | null {
    return (this.sql.exec(q, ...args).toArray()[0] as T) ?? null;
  }
  private all<T>(q: string, ...args: unknown[]): T[] {
    return this.sql.exec(q, ...args).toArray() as T[];
  }
  private meta(key: string): string | null {
    return this.one<{ value: string }>("SELECT value FROM meta WHERE key = ?", key)?.value ?? null;
  }
  private setMeta(key: string, value: string | null) {
    this.sql.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", key, value);
  }
  private log(actor: Actor, verb: string, tackId: string | null, detail?: string) {
    this.sql.exec("INSERT INTO activity (actor, verb, tack_id, detail, created_at) VALUES (?, ?, ?, ?, ?)", actorLabel(actor), verb, tackId, detail ?? null, now());
    this.sql.exec("DELETE FROM activity WHERE id <= (SELECT MAX(id) - 500 FROM activity)");
  }
  private exists() {
    return this.meta("id") !== null && this.meta("deleted") === null;
  }
  private requireBoard() {
    if (!this.exists()) throw notFound("Board not found");
  }

  // ---- board -----------------------------------------------------------------

  async createBoard(input: { id: string; title: string; description?: string | null; sections?: string[]; expires_in_hours?: number | null; bot?: string | null }, actor: Actor) {
    if (this.meta("id")) throw bad("Board already exists");
    this.setMeta("id", input.id);
    this.setMeta("title", clip(input.title, 120) || "Untitled board");
    this.setMeta("description", input.description ? clip(input.description, 400) : null);
    this.setMeta("sections", JSON.stringify(sectionNames(input.sections, "sections")));
    this.setMeta("agent_id", actor.kind === "agent" ? actor.id : PRIMARY_AGENT);
    this.setMeta("bot", input.bot ? clip(input.bot, 60) : null);
    this.setMeta("created_at", String(now()));
    this.setMeta("expires_at", input.expires_in_hours ? String(expiryFrom(input.expires_in_hours)) : null);
    this.log(actor, "made this board", null);
    await this.changed(actor);
    await this.scheduleAlarm();
    return this.boardInfo();
  }

  async updateBoard(patch: { default_view?: string; title?: string; description?: string | null; expires_in_hours?: number | null; agent_id?: string } & SectionsPatch, actor: Actor) {
    this.requireBoard();
    if (patch.default_view !== undefined && !BOARD_VIEWS.includes(patch.default_view)) {
      throw bad("default_view must be one of " + BOARD_VIEWS.join(", "));
    }
    if (patch.title !== undefined) this.setMeta("title", clip(patch.title, 120));
    if (patch.description !== undefined) this.setMeta("description", patch.description ? clip(patch.description, 400) : null);
    const deleted = this.editSections(patch, actor);
    if (patch.default_view !== undefined) this.setMeta("default_view", patch.default_view);
    if (patch.expires_in_hours !== undefined) this.setMeta("expires_at", patch.expires_in_hours ? String(expiryFrom(patch.expires_in_hours)) : null);
    if (patch.agent_id !== undefined) this.setMeta("agent_id", patch.agent_id);
    await this.changed(actor);
    await this.scheduleAlarm();
    return { ...this.boardInfo(), ...(deleted.length ? { deleted_sections: deleted } : {}) };
  }

  /**
   * Renames, then deletes, then orders sections. Each step reads the sections as they are, so
   * sending the same change twice ends in the same place. A deleted section's tacks go to no section.
   */
  private editSections(patch: SectionsPatch, actor: Actor): DeletedSection[] {
    const renames = sectionRenames(patch.rename_sections);
    const doomed = sectionNames(patch.delete_sections, "delete_sections");
    const order = sectionNames(patch.sections, "sections");
    if (!renames.length && !doomed.length && patch.sections === undefined) return [];
    const both = order.find((n) => doomed.includes(n));
    if (both) throw bad(`"${both}" is in both sections and delete_sections`);
    const list = this.sectionList();
    for (const [from, to] of renames) {
      const i = list.indexOf(from);
      if (i < 0 && list.includes(to)) continue;
      if (i < 0) throw notFound(`There's no section called "${from}"`);
      if (list.includes(to)) throw bad(`There's already a section called "${to}"`);
      list[i] = to;
      this.sql.exec("UPDATE tacks SET section = ? WHERE section = ?", to, from);
      this.log(actor, `renamed the section ${from} to ${to}`, null);
    }
    const deleted: DeletedSection[] = [];
    for (const name of doomed) {
      const index = list.indexOf(name);
      if (index < 0) continue;
      const tack_ids = this.all<{ id: string }>("SELECT id FROM tacks WHERE section = ?", name).map((r) => r.id);
      this.sql.exec("UPDATE tacks SET section = NULL WHERE section = ?", name);
      list.splice(index, 1);
      deleted.push({ name, index, tack_ids });
      this.log(actor, `deleted the section ${name}`, null);
    }
    let next = list;
    if (patch.sections !== undefined) {
      next = [...order, ...list.filter((n) => !order.includes(n))];
      for (const n of order) if (!list.includes(n)) this.log(actor, `added the section ${n}`, null);
      if (next.filter((n) => list.includes(n)).join("\n") !== list.join("\n")) this.log(actor, "reordered the sections", null);
    }
    this.setMeta("sections", JSON.stringify(next));
    return deleted;
  }

  /** Undo for a deleted section: back in its place, with the tacks it held that are still in no section. */
  async restoreSection(input: DeletedSection, actor: Actor) {
    this.requireBoard();
    const [name] = sectionNames([input?.name], "name");
    const ids = sectionNames(input?.tack_ids ?? [], "tack_ids");
    if (!name) throw bad("Say which section to bring back");
    const list = this.sectionList();
    if (!list.includes(name)) list.splice(Math.min(Math.max(0, Math.trunc(Number(input.index)) || 0), list.length), 0, name);
    this.setMeta("sections", JSON.stringify(list));
    this.sql.exec("UPDATE tacks SET section = ? WHERE section IS NULL AND id IN (SELECT value FROM json_each(?))", name, JSON.stringify(ids));
    this.log(actor, `brought back the section ${name}`, null);
    await this.changed(actor);
    return this.boardInfo();
  }

  /** The board's sections in order. Sections that only a tack still names (older boards could leave these) come last. */
  private sectionList(): string[] {
    const list = JSON.parse(this.meta("sections") ?? "[]") as string[];
    const named = this.all<{ section: string }>(
      "SELECT section FROM tacks WHERE section IS NOT NULL AND archived_at IS NULL AND (expires_at IS NULL OR expires_at > ?) GROUP BY section ORDER BY MIN(position)", now(),
    );
    for (const { section } of named) if (!list.includes(section)) list.push(section);
    return list;
  }

  boardInfo() {
    this.requireBoard();
    return {
      id: this.meta("id")!,
      title: this.meta("title")!,
      description: this.meta("description"),
      sections: this.sectionList(),
      default_view: this.meta("default_view") ?? "cards",
      agent_id: this.meta("agent_id"),
      bot: this.meta("bot"),
      created_at: Number(this.meta("created_at")),
      expires_at: this.meta("expires_at") ? Number(this.meta("expires_at")) : null,
    };
  }

  /** Everything the board screen needs, in one call. */
  snapshot(opts: { tackId?: string | null } = {}) {
    const board = this.boardInfo();
    let tacks = this.all<TackRow>("SELECT * FROM tacks WHERE archived_at IS NULL AND (expires_at IS NULL OR expires_at > ?) ORDER BY position", now());
    if (opts.tackId) tacks = tacks.filter((t) => t.id === opts.tackId);
    // The order the board shows them in: tacks that ask something, then each section in turn, then the rest.
    const rank = new Map(board.sections.map((name, i) => [name, i]));
    const place = (t: TackRow) => (t.card_ask_open ? -1 : t.section ? rank.get(t.section) ?? rank.size : rank.size);
    tacks.sort((a, b) => place(a) - place(b) || a.position - b.position);
    const pending = this.all<{ tack_id: string; n: number }>("SELECT tack_id, COUNT(*) AS n FROM responses WHERE picked_up_at IS NULL GROUP BY tack_id");
    const pendingBy = new Map(pending.map((p) => [p.tack_id, p.n]));
    return {
      board,
      tacks: tacks.map((t) => ({
        ...publicTack(t),
        state: t.kind === "checklist" || t.kind === "poll" ? this.stateOf(t.id) : undefined,
        waiting_responses: pendingBy.get(t.id) ?? 0,
      })),
      activity: this.all<{ actor: string; verb: string; tack_id: string | null; tack_title: string | null; detail: string | null; created_at: number }>(
        "SELECT a.actor, a.verb, a.tack_id, t.title AS tack_title, a.detail, a.created_at FROM activity a LEFT JOIN tacks t ON t.id = a.tack_id ORDER BY a.id DESC LIMIT 30",
      ),
      presence: this.presence(),
    };
  }

  // ---- tacks -----------------------------------------------------------------

  async createTack(input: TackInput, actor: Actor) {
    this.requireBoard();
    const kind = input.kind ?? (input.files?.length ? "app" : "page");
    if (!KINDS.includes(kind)) throw bad(`Unknown kind "${kind}". Use one of: ${KINDS.join(", ")}`);
    const id = randomId(10);
    const t = now();
    const pos = this.endPosition();
    const section = input.section ? clip(input.section, 60) : null;
    if (section) this.ensureSection(section);
    const entry = defaultEntry(kind, input);
    this.sql.exec(
      `INSERT INTO tacks (id, section, position, kind, title, entry, version, data_json, bot, created_by, created_at, updated_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)`,
      id, section, pos, kind, clip(input.title ?? "", 140) || "Untitled", entry, null, input.bot ? clip(input.bot, 60) : null, actorLabel(actor), t, t, expiryFrom(input.expires_in_hours),
    );
    if (FREEFORM.includes(kind)) {
      const files = await this.collectFiles(kind, input);
      if (!files.size) throw bad(kind === "file" ? "A file tack needs one file (files: [{path, content, encoding: 'base64'}])" : "Give the tack some content (content) or files (files)");
      if (!files.has(entry)) throw bad(`The entry file "${entry}" is missing. Files: ${[...files.keys()].join(", ")}`);
      await this.writeVersion(id, 1, files, actor, input.note ?? "First version");
    } else {
      this.applyBuiltin(id, kind, input.data ?? {}, actor, true);
      this.sql.exec("UPDATE tacks SET version = 1 WHERE id = ?", id);
    }
    if (input.card) this.applyCard(id, input.card);
    this.log(actor, `tacked ${article(kind)}`, id, input.title);
    this.markWorking(actor, id);
    await this.changed(actor, id);
    await this.scheduleAlarm();
    return this.tackInfo(id);
  }

  async updateTack(id: string, input: TackInput, actor: Actor) {
    const tack = this.getTackRow(id);
    if (input.title !== undefined) this.sql.exec("UPDATE tacks SET title = ? WHERE id = ?", clip(input.title, 140), id);
    if (input.section !== undefined) {
      const section = input.section ? clip(input.section, 60) : null;
      if (section) this.ensureSection(section);
      this.sql.exec("UPDATE tacks SET section = ? WHERE id = ?", section, id);
    }
    if (input.expires_in_hours !== undefined) this.sql.exec("UPDATE tacks SET expires_at = ? WHERE id = ?", expiryFrom(input.expires_in_hours), id);
    if (input.card) this.applyCard(id, input.card);
    let newVersion = false;
    if (FREEFORM.includes(tack.kind) && (input.content !== undefined || input.files?.length || input.remove_paths?.length)) {
      const base = input.replace_all_files ? new Map<string, FileRef>() : this.filesOf(id, tack.version);
      const incoming = await this.collectFiles(tack.kind, { ...input, entry: tack.entry });
      for (const p of input.remove_paths ?? []) base.delete(cleanPath(p));
      for (const [p, ref] of incoming) base.set(p, ref);
      if (!base.has(tack.entry)) throw bad(`The entry file "${tack.entry}" would be missing`);
      await this.writeVersion(id, tack.version + 1, base, actor, input.note ?? null);
      newVersion = true;
    } else if (!FREEFORM.includes(tack.kind) && input.data) {
      this.applyBuiltin(id, tack.kind, input.data, actor, false);
      this.sql.exec("UPDATE tacks SET version = version + 1 WHERE id = ?", id);
      newVersion = true;
    }
    this.sql.exec("UPDATE tacks SET updated_at = ? WHERE id = ?", now(), id);
    const renamed = input.title !== undefined && input.section === undefined && input.card === undefined && input.expires_in_hours === undefined;
    this.log(actor, newVersion ? "updated" : renamed ? "renamed" : "changed", id, input.note);
    this.markWorking(actor, id);
    await this.changed(actor, id);
    await this.scheduleAlarm();
    return this.tackInfo(id);
  }

  /** Find-and-replace edits on one file, producing a new version. */
  async editTack(id: string, edits: { find: string; replace: string; all?: boolean }[], path: string | undefined, actor: Actor, note?: string) {
    const tack = this.getTackRow(id);
    if (!FREEFORM.includes(tack.kind) || tack.kind === "file") throw bad("edit_tack works on page, app, doc and deck tacks");
    if (!edits?.length) throw bad("Give at least one edit");
    const target = cleanPath(path ?? tack.entry);
    const files = this.filesOf(id, tack.version);
    const ref = files.get(target);
    if (!ref) throw bad(`No file "${target}". Files: ${[...files.keys()].join(", ")}`);
    let text = new TextDecoder().decode(await this.readBlob(ref.hash));
    for (const [i, e] of edits.entries()) {
      if (!e.find) throw bad(`Edit ${i + 1} has an empty "find"`);
      const count = text.split(e.find).length - 1;
      if (count === 0) throw bad(`Edit ${i + 1}: text not found in ${target}. Read the current file with get_tack and copy the text exactly.`);
      if (count > 1 && !e.all) throw bad(`Edit ${i + 1}: text appears ${count} times in ${target}. Add more surrounding text, or set all: true.`);
      text = e.all ? text.split(e.find).join(e.replace) : text.replace(e.find, () => e.replace);
    }
    const body = new TextEncoder().encode(text);
    files.set(target, { hash: await this.putBlob(body), type: ref.type, size: body.byteLength });
    await this.writeVersion(id, tack.version + 1, files, actor, note ?? `Edited ${target}`);
    this.sql.exec("UPDATE tacks SET updated_at = ? WHERE id = ?", now(), id);
    this.log(actor, "edited", id, note);
    this.markWorking(actor, id);
    await this.changed(actor, id);
    return this.tackInfo(id);
  }

  async tackInfo(id: string, opts: { version?: number; include_files?: boolean } = {}) {
    const t = this.getTackRow(id);
    const version = opts.version ?? t.version;
    const info: Record<string, unknown> = { ...publicTack(t) };
    if (FREEFORM.includes(t.kind)) {
      const files = this.filesOf(id, version);
      info.version = version;
      info.files = [...files].map(([path, f]) => ({ path, type: f.type, size: f.size }));
      if (opts.include_files) {
        const out: { path: string; content: string; encoding: string }[] = [];
        for (const [path, f] of files) {
          const body = await this.readBlob(f.hash);
          const textual = /^(text\/|application\/(json|javascript|xml)|image\/svg)/.test(f.type);
          out.push(textual
            ? { path, content: new TextDecoder().decode(body), encoding: "utf8" }
            : { path, content: f.size > 200_000 ? "(binary file not included)" : bytesToB64(new Uint8Array(body)), encoding: "base64" });
        }
        info.contents = out;
      }
      info.versions = this.all<{ version: number; note: string | null; created_by: string; created_at: number }>(
        "SELECT version, note, created_by, created_at FROM versions WHERE tack_id = ? ORDER BY version DESC LIMIT 20", id,
      );
    } else {
      info.state = this.stateOf(id);
    }
    return info;
  }

  listTacks() {
    this.requireBoard();
    return this.all<TackRow>("SELECT * FROM tacks WHERE archived_at IS NULL AND (expires_at IS NULL OR expires_at > ?) ORDER BY position", now()).map(publicTack);
  }

  /** Raw file for the content server. */
  async getFile(id: string, version: number, path: string): Promise<{ body: ArrayBuffer; type: string; kind: Kind; title: string; entry: string } | null> {
    const t = this.one<TackRow>("SELECT * FROM tacks WHERE id = ? AND archived_at IS NULL", id);
    if (!t || (t.expires_at && t.expires_at < now())) return null;
    const files = this.filesOf(id, version);
    const ref = files.get(path);
    if (!ref) return null;
    return { body: await this.readBlob(ref.hash), type: ref.type, kind: t.kind, title: t.title, entry: t.entry };
  }

  async archiveTack(id: string, actor: Actor) {
    this.getTackRow(id);
    this.sql.exec("UPDATE tacks SET archived_at = ? WHERE id = ?", now(), id);
    this.log(actor, "removed", id);
    await this.changed(actor, id);
    return { archived: id };
  }

  /** Brings back an archived tack, where it was. */
  async restoreTack(id: string, actor: Actor) {
    this.requireBoard();
    if (!this.one("SELECT 1 AS x FROM tacks WHERE id = ? AND archived_at IS NOT NULL", id)) throw notFound("There's no removed tack to bring back");
    this.sql.exec("UPDATE tacks SET archived_at = NULL WHERE id = ?", id);
    this.log(actor, "restored", id);
    await this.changed(actor, id);
    await this.scheduleAlarm();
    return this.tackInfo(id);
  }

  async deleteTack(id: string, actor: Actor) {
    this.getTackRow(id);
    this.purgeTack(id);
    this.log(actor, "deleted a tack", null);
    await this.changed(actor);
    return { deleted: id };
  }

  /**
   * Puts a tack in a section, at its end, or just before another tack (`before`), which also picks the
   * section. `before: null` means the end. A new section with no `before` also means the end.
   */
  async moveTack(id: string, to: { section?: string | null; before?: string | null }, actor: Actor) {
    const t = this.getTackRow(id);
    const wanted = to.section === undefined ? undefined : to.section ? clip(to.section, 60) : null;
    if (to.before !== undefined || (wanted !== undefined && wanted !== t.section)) {
      const spot = this.spot(id, wanted, to.before);
      const section = spot.section === undefined ? t.section : spot.section;
      if (section) this.ensureSection(section);
      this.sql.exec("UPDATE tacks SET section = ?, position = ? WHERE id = ?", section, spot.position, id);
      // Reordering within a section isn't worth a line in Activity; changing section is.
      if (section !== t.section) this.log(actor, "moved", id, section ? `to ${section}` : "out of its section");
    }
    await this.changed(actor, id);
    return this.tackInfo(id);
  }

  /** Where a tack lands: just before `before`, in that tack's section, or else at the end. */
  private spot(id: string, section: string | null | undefined, before: string | null | undefined): { section: string | null | undefined; position: number } {
    if (!before) return { section, position: this.endPosition() };
    if (before === id) throw bad("A tack can't go before itself");
    const b = this.one<{ section: string | null }>("SELECT section FROM tacks WHERE id = ? AND archived_at IS NULL", before);
    if (!b) throw notFound("The tack to put it before isn't on this board");
    if (section !== undefined && section !== b.section) throw bad(`That tack is in ${b.section ? `the section ${b.section}` : "no section"}, not ${section ? `the section ${section}` : "no section"}`);
    return { section: b.section, position: this.positionBefore(before, id) };
  }

  private endPosition() {
    return (this.one<{ p: number | null }>("SELECT MAX(position) AS p FROM tacks")?.p ?? 0) + 1;
  }

  /** Halfway between `before` and whatever precedes it. Positions are renumbered when the gap gets too fine. */
  private positionBefore(before: string, self: string) {
    const gap = () => {
      const b = this.one<{ position: number }>("SELECT position FROM tacks WHERE id = ?", before)!.position;
      return [this.one<{ p: number | null }>("SELECT MAX(position) AS p FROM tacks WHERE position < ? AND id != ?", b, self)?.p ?? b - 1, b];
    };
    let [prev, b] = gap();
    if (b - prev < 1e-6) {
      this.all<{ id: string }>("SELECT id FROM tacks ORDER BY position, rowid").forEach((r, i) => this.sql.exec("UPDATE tacks SET position = ? WHERE id = ?", i + 1, r.id));
      [prev, b] = gap();
    }
    return (prev + b) / 2;
  }

  // ---- moving a tack to another board (see transferTack) -------------------------

  exportTack(id: string): TackExport {
    const tack = this.getTackRow(id);
    const versions = this.all<TackExport["versions"][number]>("SELECT version, files_json, note, created_by, created_at FROM versions WHERE tack_id = ? ORDER BY version", id);
    const hashes = new Set<string>();
    for (const v of versions) for (const f of Object.values(JSON.parse(v.files_json) as Record<string, FileRef>)) hashes.add(f.hash);
    return {
      tack, versions,
      state: this.all("SELECT key, value, updated_by, updated_at FROM state WHERE tack_id = ?", id),
      responses: this.all("SELECT type, data_json, from_viewer, created_at, delivered_at, delivery_note, picked_up_at, picked_up_by, reply_text, reply_at FROM responses WHERE tack_id = ? ORDER BY id", id),
      blobs: this.all("SELECT hash, size, in_r2 FROM blobs WHERE hash IN (SELECT value FROM json_each(?))", JSON.stringify([...hashes])),
    };
  }

  blobBody(hash: string) {
    return this.readBlob(hash);
  }

  missingBlobs(hashes: string[]): string[] {
    const have = new Set(this.all<{ hash: string }>("SELECT hash FROM blobs WHERE hash IN (SELECT value FROM json_each(?))", JSON.stringify(hashes)).map((b) => b.hash));
    return hashes.filter((h) => !have.has(h));
  }

  /** A file body arriving with a moved tack. Null means it was already copied in R2. */
  importBlob(hash: string, body: ArrayBuffer | null, size: number) {
    this.requireBoard();
    this.sql.exec("INSERT OR IGNORE INTO blobs (hash, body, size, in_r2) VALUES (?, ?, ?, ?)", hash, body, size, body ? 0 : 1);
  }

  /** Puts a moved tack on this board, where moveTack would. Its files must already be here. Importing the same tack again replaces it. */
  async importTack(exp: TackExport, to: { section?: string | null; before?: string | null }, fromTitle: string, actor: Actor) {
    this.requireBoard();
    const t = exp.tack;
    const spot = this.spot(t.id, to.section === undefined ? undefined : to.section ? clip(to.section, 60) : null, to.before);
    const sec = spot.section ?? null;
    if (sec) this.ensureSection(sec);
    for (const q of ["DELETE FROM versions WHERE tack_id = ?", "DELETE FROM state WHERE tack_id = ?", "DELETE FROM responses WHERE tack_id = ?", "DELETE FROM tacks WHERE id = ?"]) this.sql.exec(q, t.id);
    const pos = spot.position;
    this.sql.exec(
      `INSERT INTO tacks (id, section, position, kind, title, entry, version, data_json, status_text, status_at, status_by, card_summary, card_ask, card_ask_label,
       card_ask_open, bot, created_by, created_at, updated_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      t.id, sec, pos, t.kind, t.title, t.entry, t.version, t.data_json, t.status_text, t.status_at, t.status_by, t.card_summary, t.card_ask, t.card_ask_label,
      t.card_ask_open, t.bot ?? null, t.created_by, t.created_at, now(), t.expires_at,
    );
    for (const v of exp.versions) {
      this.sql.exec("INSERT INTO versions (tack_id, version, files_json, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)", t.id, v.version, v.files_json, v.note, v.created_by, v.created_at);
    }
    for (const st of exp.state) {
      this.sql.exec("INSERT INTO state (tack_id, key, value, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)", t.id, st.key, st.value, st.updated_by, st.updated_at);
    }
    let unsent = false;
    for (const r of exp.responses) {
      const waiting = !r.delivered_at && !r.picked_up_at; // this board's agent gets woken for these
      unsent ||= waiting;
      this.sql.exec(
        "INSERT INTO responses (tack_id, type, data_json, from_viewer, created_at, delivered_at, delivery_note, picked_up_at, picked_up_by, reply_text, reply_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        t.id, r.type, r.data_json, r.from_viewer, r.created_at, r.delivered_at, waiting ? null : r.delivery_note, r.picked_up_at, r.picked_up_by, r.reply_text, r.reply_at,
      );
    }
    this.log(actor, "moved", t.id, `here from ${fromTitle}`);
    await this.changed(actor, t.id);
    if (unsent) await this.queueWake();
    else await this.scheduleAlarm();
    return this.tackInfo(t.id);
  }

  /** The old board's side of a move: the tack now lives on another board. */
  async dropMovedTack(id: string, toTitle: string, actor: Actor) {
    const t = this.getTackRow(id);
    this.purgeTack(id);
    this.log(actor, `moved ${t.title}`, null, `to ${toTitle}`);
    await this.changed(actor, id);
    return { moved: id };
  }

  async deleteBoard(actor: Actor) {
    this.requireBoard();
    const id = this.meta("id")!;
    await this.purgeR2();
    await this.ctx.storage.deleteAll();
    this.sql.exec(SCHEMA);
    this.setMeta("id", id);
    this.setMeta("deleted", String(now()));
    await homeStub(this.env).removeBoard(id);
    this.broadcast({ t: "gone" });
    return { deleted: id, by: actor.name };
  }

  // ---- status, state, responses ----------------------------------------------

  async setStatus(tackId: string | null, text: string | null, actor: Actor) {
    this.requireBoard();
    if (tackId) {
      this.getTackRow(tackId);
      this.sql.exec("UPDATE tacks SET status_text = ?, status_at = ?, status_by = ? WHERE id = ?", text ? clip(text, 120) : null, now(), actor.name, tackId);
    } else {
      this.setMeta("status", text ? JSON.stringify({ text: clip(text, 120), by: actor.name, at: now() }) : null);
    }
    this.markWorking(actor, tackId, !!text);
    await this.changed(actor, tackId ?? undefined, { quiet: true });
    return { ok: true };
  }

  stateOf(tackId: string): Record<string, unknown> {
    return Object.fromEntries(this.all<{ key: string; value: string }>("SELECT key, value FROM state WHERE tack_id = ?", tackId).map((r) => [r.key, JSON.parse(r.value)]));
  }

  getState(tackId: string) {
    this.getTackRow(tackId);
    return this.stateOf(tackId);
  }

  async setState(tackId: string, patch: Record<string, unknown>, actor: Actor) {
    this.getTackRow(tackId);
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw bad("State must be an object of keys to values");
    const size = JSON.stringify(patch).length;
    if (size > 256_000) throw bad("State update too large (256 KB max)");
    for (const [k, v] of Object.entries(patch)) {
      const key = clip(k, 100);
      if (v === null || v === undefined) this.sql.exec("DELETE FROM state WHERE tack_id = ? AND key = ?", tackId, key);
      else this.sql.exec("INSERT OR REPLACE INTO state (tack_id, key, value, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)", tackId, key, JSON.stringify(v), actorLabel(actor), now());
    }
    const state = this.stateOf(tackId);
    if (JSON.stringify(state).length > 1_000_000) throw bad("A tack's state is limited to 1 MB");
    this.broadcast({ t: "state", tack_id: tackId, state });
    if (actor.kind === "agent") this.markWorking(actor, tackId);
    await this.changed(actor, tackId, { quiet: true });
    return state;
  }

  async respond(tackId: string, type: string, data: unknown, actor: Actor) {
    const t = this.getTackRow(tackId);
    if (actor.kind === "share" && actor.access !== "respond") throw new Error("This link is view-only");
    if (clip(type, 60) === "ask_dismissed") throw bad("Only the owner can dismiss a question");
    return this.storeResponse(t, type, data, actor);
  }

  async dismissAsk(tackId: string, ask: string, updatedAt: number, actor: Actor) {
    if (actor.kind !== "owner") throw bad("Only the owner can dismiss a question");
    const t = this.getTackRow(tackId);
    // A second click or a stale tab must never dismiss a later ask, even with the same wording.
    if (!t.card_ask_open || t.card_ask !== ask || t.updated_at !== updatedAt) throw bad("This question has changed or closed");
    return this.storeResponse(t, "ask_dismissed", { ask: t.card_ask }, actor);
  }

  private async storeResponse(t: TackRow, type: string, data: unknown, actor: Actor) {
    const tackId = t.id;
    const payload = JSON.stringify(data ?? null);
    if (payload.length > 64_000) throw bad("Response too large (64 KB max)");
    this.sql.exec("INSERT INTO responses (tack_id, type, data_json, from_viewer, created_at) VALUES (?, ?, ?, ?, ?)", tackId, clip(type || "response", 60), payload, actorLabel(actor), now());
    const id = this.one<{ id: number }>("SELECT last_insert_rowid() AS id")!.id;
    if (t.card_ask_open) this.sql.exec("UPDATE tacks SET card_ask_open = 0 WHERE id = ?", tackId);
    if (type === "ask_dismissed") this.log(actor, "dismissed the question on", tackId, t.card_ask ?? undefined);
    else this.log(actor, "responded on", tackId, summarize(type, data));
    await this.changed(actor, tackId);
    await this.queueWake();
    return this.responseView(id);
  }

  responses(opts: { tack_id?: string; limit?: number } = {}) {
    const rows = opts.tack_id
      ? this.all<ResponseRow>("SELECT * FROM responses WHERE tack_id = ? ORDER BY id DESC LIMIT ?", opts.tack_id, opts.limit ?? 20)
      : this.all<ResponseRow>("SELECT * FROM responses ORDER BY id DESC LIMIT ?", opts.limit ?? 20);
    return rows.map((r) => this.responseView(r.id));
  }

  /** For agents: responses nobody has picked up yet. Picking them up shows "Grok got it" to the person. */
  async readResponses(opts: { tack_id?: string; include_picked_up?: boolean; limit?: number }, actor: Actor) {
    this.requireBoard();
    const where = [opts.include_picked_up ? "1=1" : "picked_up_at IS NULL", opts.tack_id ? "tack_id = ?" : "1=1"].join(" AND ");
    const args: unknown[] = opts.tack_id ? [opts.tack_id] : [];
    const rows = this.all<ResponseRow>(`SELECT * FROM responses WHERE ${where} ORDER BY id LIMIT ?`, ...args, Math.min(opts.limit ?? 50, 200));
    const fresh = rows.filter((r) => !r.picked_up_at).map((r) => r.id);
    if (fresh.length) {
      this.sql.exec("UPDATE responses SET picked_up_at = ?, picked_up_by = ? WHERE id IN (SELECT value FROM json_each(?))", now(), actor.name, JSON.stringify(fresh));
      this.log(actor, fresh.length === 1 ? "picked up a response" : `picked up ${fresh.length} responses`, null);
      await this.changed(actor);
    }
    return rows.map((r) => this.responseView(r.id));
  }

  async reply(responseId: number, text: string, actor: Actor) {
    const r = this.one<ResponseRow>("SELECT * FROM responses WHERE id = ?", responseId);
    if (!r) throw notFound("Response not found");
    this.sql.exec("UPDATE responses SET reply_text = ?, reply_at = ?, picked_up_at = COALESCE(picked_up_at, ?), picked_up_by = COALESCE(picked_up_by, ?) WHERE id = ?",
      clip(text, 2000), now(), now(), actor.name, responseId);
    this.log(actor, "replied on", r.tack_id, clip(text, 120));
    this.markWorking(actor, r.tack_id, false);
    await this.changed(actor, r.tack_id);
    return this.responseView(responseId);
  }

  private responseView(id: number) {
    const r = this.one<ResponseRow & { title: string; bot: string | null }>("SELECT r.*, t.title, t.bot FROM responses r LEFT JOIN tacks t ON t.id = r.tack_id WHERE r.id = ?", id)!;
    return {
      id: r.id, tack_id: r.tack_id, tack_title: r.title, bot: r.bot, board_id: this.meta("id"), type: r.type, data: JSON.parse(r.data_json),
      from: r.from_viewer, created_at: r.created_at, delivered_at: r.delivered_at, delivery_note: r.delivery_note,
      picked_up_at: r.picked_up_at, picked_up_by: r.picked_up_by, reply: r.reply_text, reply_at: r.reply_at,
    };
  }

  // ---- built-in kinds ----------------------------------------------------------

  /** Owner and share viewers act on built-in tacks (check an item, vote) through this. */
  async builtinAction(tackId: string, action: { op: string; [k: string]: unknown }, actor: Actor) {
    const t = this.getTackRow(tackId);
    if (actor.kind === "share" && actor.access !== "respond") throw new Error("This link is view-only");
    const state = this.stateOf(tackId);
    if (t.kind === "checklist") {
      const items = (state.items as ChecklistItem[]) ?? [];
      if (action.op === "toggle") {
        const item = items.find((i) => i.id === action.id);
        if (!item) throw notFound("Item not found");
        item.done = !item.done;
        item.by = actor.name;
        await this.setState(tackId, { items }, actor);
        this.log(actor, item.done ? `checked off ${item.text}` : `unchecked ${item.text}`, tackId);
      } else if (action.op === "add") {
        const text = clip(String(action.text ?? ""), 200);
        if (!text) throw bad("Item text is empty");
        items.push({ id: randomId(6), text, done: false, by: actor.name });
        await this.setState(tackId, { items }, actor);
        this.log(actor, `added ${text}`, tackId);
      } else throw bad("Unknown checklist action");
      await this.changed(actor, tackId);
      return this.stateOf(tackId);
    }
    if (t.kind === "poll") {
      if (action.op !== "vote") throw bad("Unknown poll action");
      const data = JSON.parse(t.data_json ?? "{}") as { options?: string[] };
      const option = Number(action.option);
      if (!Number.isInteger(option) || option < 0 || option >= (data.options?.length ?? 0)) throw bad("Pick one of the options");
      const votes = (state.votes as Record<string, number>) ?? {};
      votes[actor.kind === "owner" ? "You" : actor.name] = option;
      await this.setState(tackId, { votes }, actor);
      await this.respond(tackId, "vote", { option, label: data.options![option] }, actor);
      return this.stateOf(tackId);
    }
    throw bad("This tack has no actions");
  }

  private applyBuiltin(id: string, kind: Kind, data: Record<string, unknown>, actor: Actor, creating: boolean) {
    if (kind === "note") {
      const text = String(data.text ?? "");
      if (!text) throw bad("A note needs data.text");
      this.sql.exec("UPDATE tacks SET data_json = ? WHERE id = ?", JSON.stringify({ text: clip(text, 10_000) }), id);
    } else if (kind === "checklist") {
      const raw = (data.items as unknown[]) ?? [];
      if (!Array.isArray(raw)) throw bad("data.items must be a list");
      const prev = creating ? [] : ((this.stateOf(id).items as ChecklistItem[]) ?? []);
      const items: ChecklistItem[] = raw.map((it) => {
        const text = clip(typeof it === "string" ? it : String((it as { text?: string }).text ?? ""), 200);
        const old = prev.find((p) => p.text === text);
        const done = typeof it === "object" && it !== null && "done" in it ? !!(it as { done?: boolean }).done : old?.done ?? false;
        return { id: old?.id ?? randomId(6), text, done, by: old?.by ?? actor.name };
      }).filter((i) => i.text);
      this.sql.exec("INSERT OR REPLACE INTO state (tack_id, key, value, updated_by, updated_at) VALUES (?, 'items', ?, ?, ?)", id, JSON.stringify(items), actorLabel(actor), now());
      this.sql.exec("UPDATE tacks SET data_json = ? WHERE id = ?", JSON.stringify({}), id);
    } else if (kind === "poll") {
      const question = clip(String(data.question ?? ""), 200);
      const options = ((data.options as unknown[]) ?? []).map((o) => clip(String(o), 120)).filter(Boolean);
      if (!question || options.length < 2) throw bad("A poll needs data.question and at least two data.options");
      this.sql.exec("UPDATE tacks SET data_json = ? WHERE id = ?", JSON.stringify({ question, options }), id);
      if (creating) this.applyCard(id, { ask: question, ask_label: "Vote" });
    } else if (kind === "link") {
      const url = String(data.url ?? "");
      if (!/^https?:\/\//.test(url)) throw bad("A link needs data.url starting with http:// or https://");
      const keep = ["url", "title", "description", "site", "image", "author", "text", "posted_at"];
      const clean = Object.fromEntries(keep.filter((k) => data[k] !== undefined).map((k) => [k, clip(String(data[k]), k === "text" ? 4000 : 400)]));
      this.sql.exec("UPDATE tacks SET data_json = ? WHERE id = ?", JSON.stringify(clean), id);
    }
  }

  private applyCard(id: string, card: CardInput) {
    if (card.summary !== undefined) this.sql.exec("UPDATE tacks SET card_summary = ? WHERE id = ?", card.summary ? clip(card.summary, 200) : null, id);
    if (card.ask !== undefined) {
      this.sql.exec("UPDATE tacks SET card_ask = ?, card_ask_label = ?, card_ask_open = ? WHERE id = ?",
        card.ask ? clip(card.ask, 200) : null, card.ask ? clip(card.ask_label ?? "Respond", 24) : null, card.ask ? 1 : 0, id);
    } else if (card.ask_label !== undefined) {
      this.sql.exec("UPDATE tacks SET card_ask_label = ? WHERE id = ?", card.ask_label ? clip(card.ask_label, 24) : null, id);
    }
  }

  // ---- files -----------------------------------------------------------------

  private async collectFiles(kind: Kind, input: TackInput): Promise<Map<string, FileRef>> {
    const out = new Map<string, FileRef>();
    const add = async (path: string, body: Uint8Array, type?: string) => {
      const p = cleanPath(path);
      out.set(p, { hash: await this.putBlob(body), type: cleanType(type, p), size: body.byteLength });
    };
    if (input.content !== undefined) {
      const entry = defaultEntry(kind, input);
      await add(entry, new TextEncoder().encode(String(input.content)));
    }
    for (const f of input.files ?? []) {
      if (!f || typeof f.path !== "string") throw bad("Each file needs a path");
      const body = f.encoding === "base64" ? b64ToBytes(String(f.content ?? "")) : new TextEncoder().encode(String(f.content ?? ""));
      await add(f.path, body, f.type);
    }
    if (out.size > 300) throw bad("A tack can hold up to 300 files");
    return out;
  }

  /** Imported files (from URLs) arrive as bytes. */
  async createFileTack(input: { title: string; filename: string; bytes: ArrayBuffer; type?: string; section?: string | null; card?: CardInput; expires_in_hours?: number | null; bot?: string | null }, actor: Actor) {
    return this.createTack({
      kind: "file", title: input.title, section: input.section, card: input.card, expires_in_hours: input.expires_in_hours, bot: input.bot,
      files: [{ path: input.filename, content: bytesToB64(new Uint8Array(input.bytes)), encoding: "base64", type: input.type }],
    }, actor);
  }

  private async putBlob(body: Uint8Array): Promise<string> {
    const hash = await sha256Hex(body);
    if (this.one("SELECT 1 AS x FROM blobs WHERE hash = ?", hash)) return hash;
    if (body.byteLength <= MAX_INLINE) {
      this.sql.exec("INSERT INTO blobs (hash, body, size, in_r2) VALUES (?, ?, ?, 0)", hash, body, body.byteLength);
    } else if (this.env.FILES) {
      await this.env.FILES.put(`${this.meta("id")}/${hash}`, body);
      this.sql.exec("INSERT INTO blobs (hash, body, size, in_r2) VALUES (?, NULL, ?, 1)", hash, body.byteLength);
    } else {
      throw bad(`This file is ${(body.byteLength / 1e6).toFixed(1)} MB. Without R2, Tack stores files up to 1.9 MB. Turn on R2 storage in Settings to add larger files.`);
    }
    return hash;
  }

  private async readBlob(hash: string): Promise<ArrayBuffer> {
    const row = this.one<{ body: ArrayBuffer | null; in_r2: number }>("SELECT body, in_r2 FROM blobs WHERE hash = ?", hash);
    if (!row) throw notFound("File content missing");
    if (row.in_r2) {
      const obj = await this.env.FILES?.get(`${this.meta("id")}/${hash}`);
      if (!obj) throw notFound("File content missing from R2");
      return obj.arrayBuffer();
    }
    return row.body!;
  }

  private filesOf(id: string, version: number): Map<string, FileRef> {
    const row = this.one<{ files_json: string }>("SELECT files_json FROM versions WHERE tack_id = ? AND version = ?", id, version);
    return new Map(Object.entries(row ? (JSON.parse(row.files_json) as Record<string, FileRef>) : {}));
  }

  private async writeVersion(id: string, version: number, files: Map<string, FileRef>, actor: Actor, note: string | null) {
    this.sql.exec("INSERT OR REPLACE INTO versions (tack_id, version, files_json, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      id, version, JSON.stringify(Object.fromEntries(files)), note ? clip(note, 200) : null, actorLabel(actor), now());
    this.sql.exec("UPDATE tacks SET version = ? WHERE id = ?", version, id);
  }

  private purgeTack(id: string) {
    for (const q of ["DELETE FROM versions WHERE tack_id = ?", "DELETE FROM state WHERE tack_id = ?", "DELETE FROM responses WHERE tack_id = ?", "DELETE FROM tacks WHERE id = ?"]) this.sql.exec(q, id);
    this.gcBlobs();
  }

  private gcBlobs() {
    const used = new Set<string>();
    for (const v of this.all<{ files_json: string }>("SELECT files_json FROM versions")) for (const f of Object.values(JSON.parse(v.files_json) as Record<string, FileRef>)) used.add(f.hash);
    for (const b of this.all<{ hash: string; in_r2: number }>("SELECT hash, in_r2 FROM blobs")) {
      if (used.has(b.hash)) continue;
      this.sql.exec("DELETE FROM blobs WHERE hash = ?", b.hash);
      if (b.in_r2) this.ctx.waitUntil(this.env.FILES?.delete(`${this.meta("id")}/${b.hash}`) ?? Promise.resolve());
    }
  }

  private async purgeR2() {
    if (!this.env.FILES) return;
    const keys = this.all<{ hash: string }>("SELECT hash FROM blobs WHERE in_r2 = 1").map((b) => `${this.meta("id")}/${b.hash}`);
    for (let i = 0; i < keys.length; i += 1000) await this.env.FILES.delete(keys.slice(i, i + 1000));
  }

  private getTackRow(id: string): TackRow {
    this.requireBoard();
    const t = this.one<TackRow>("SELECT * FROM tacks WHERE id = ? AND archived_at IS NULL", id);
    if (!t || (t.expires_at && t.expires_at < now())) throw notFound("Tack not found");
    return t;
  }

  private ensureSection(section: string) {
    const sections = JSON.parse(this.meta("sections") ?? "[]") as string[];
    if (!sections.includes(section)) this.setMeta("sections", JSON.stringify([...sections, section]));
  }

  // ---- live connections -------------------------------------------------------

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("upgrade") !== "websocket") return new Response("Expected a WebSocket", { status: 426 });
    const viewer = request.headers.get("x-tack-viewer") ?? "Someone";
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], [viewer]);
    pair[1].serializeAttachment({ viewer, at: now(), tack_id: request.headers.get("x-tack-only-tack") });
    this.broadcast({ t: "presence", presence: this.presence() });
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    if (message === "ping") ws.send("pong");
  }

  async webSocketClose(ws: WebSocket) {
    try { ws.close(); } catch { /* already closed */ }
    this.broadcast({ t: "presence", presence: this.presence() }, ws);
  }

  private presence() {
    const viewers = new Set<string>();
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() as { viewer?: string } | null;
      if (a?.viewer) viewers.add(a.viewer);
    }
    const working = this.meta("working") ? (JSON.parse(this.meta("working")!) as { name: string; until: number; tack_id: string | null }) : null;
    return { viewers: [...viewers], agent: working && working.until > now() ? working : null };
  }

  /** A socket opened from a tack-scoped share gets no messages about other tacks. */
  private broadcast(msg: { t: string; tack_id?: string | null; [k: string]: unknown }, except?: WebSocket) {
    const data = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except) continue;
      const only = (ws.deserializeAttachment() as { tack_id?: string | null } | null)?.tack_id;
      if (only && msg.tack_id && msg.tack_id !== only) continue;
      try { ws.send(data); } catch { /* closing */ }
    }
  }

  private markWorking(actor: Actor, tackId: string | null, on = true) {
    if (actor.kind !== "agent") return;
    this.setMeta("working", on ? JSON.stringify({ name: actor.name, until: now() + WORKING_MS, tack_id: tackId }) : null);
  }

  /** Tells open screens and the Home index that something changed. */
  private async changed(actor: Actor, tackId?: string, opts: { quiet?: boolean } = {}) {
    this.setMeta("updated_at", String(now()));
    this.broadcast({ t: "changed", tack_id: tackId ?? null, by: actor.name, quiet: !!opts.quiet, presence: this.presence() });
    await homeStub(this.env).upsertBoard(this.summary());
  }

  private summary(): BoardSummary {
    const info = this.boardInfo();
    const tacks = this.all<TackRow>("SELECT * FROM tacks WHERE archived_at IS NULL AND (expires_at IS NULL OR expires_at > ?) ORDER BY position", now());
    const status = this.meta("status") ? (JSON.parse(this.meta("status")!) as { text: string; by: string }) : null;
    const working = this.presence().agent;
    const statusTack = tacks.find((t) => t.status_text && t.status_at && t.status_at > now() - WORKING_MS);
    return {
      id: info.id, title: info.title, description: info.description, tack_count: tacks.length,
      needs_you: tacks.filter((t) => t.card_ask_open).length,
      working: working ? (statusTack ? `${statusTack.status_by} is ${lowerFirst(statusTack.status_text!)}` : status?.text ?? `${working.name} is working`) : null,
      cover_json: JSON.stringify(tacks.slice(-5).reverse().map((t) => ({ kind: t.kind, title: t.title }))),
      agent_id: info.agent_id, updated_at: Number(this.meta("updated_at") ?? now()), expires_at: info.expires_at, shared: 0,
    };
  }

  // ---- wake-ups and expiry -----------------------------------------------------

  private async queueWake() {
    const due = now() + BATCH_MS;
    this.sql.exec("UPDATE responses SET delivery_note = 'waiting' WHERE delivered_at IS NULL AND picked_up_at IS NULL AND delivery_note IS NULL");
    const pending = this.meta("wake_due");
    if (!pending || Number(pending) < now()) this.setMeta("wake_due", String(due));
    await this.scheduleAlarm();
  }

  private async scheduleAlarm() {
    const candidates: number[] = [];
    const wake = this.meta("wake_due");
    if (wake) candidates.push(Number(wake));
    const retry = this.one<{ n: number }>("SELECT MIN(next_at) AS n FROM deliveries WHERE status = 'retrying'")?.n;
    if (retry) candidates.push(retry);
    const exp = this.one<{ n: number }>("SELECT MIN(expires_at) AS n FROM tacks WHERE expires_at IS NOT NULL AND archived_at IS NULL")?.n;
    if (exp) candidates.push(exp);
    const boardExp = this.meta("expires_at");
    if (boardExp) candidates.push(Number(boardExp));
    if (!candidates.length) return;
    const next = Math.max(Math.min(...candidates), now() + 1000);
    const current = await this.ctx.storage.getAlarm();
    if (!current || current > next) await this.ctx.storage.setAlarm(next);
  }

  async alarm() {
    if (!this.exists()) return;
    const t = now();
    const boardExp = this.meta("expires_at");
    if (boardExp && Number(boardExp) <= t) {
      await this.deleteBoard({ kind: "owner", id: "system", name: "Tack" });
      return;
    }
    for (const row of this.all<{ id: string }>("SELECT id FROM tacks WHERE expires_at IS NOT NULL AND expires_at <= ?", t)) this.purgeTack(row.id);

    const wake = this.meta("wake_due");
    if (wake && Number(wake) <= t) {
      this.setMeta("wake_due", null);
      await this.startWake();
    }
    for (const d of this.all<{ id: number }>("SELECT id FROM deliveries WHERE status = 'retrying' AND next_at <= ?", t)) await this.attemptDelivery(d.id);
    await this.changed({ kind: "owner", id: "system", name: "Tack" }, undefined, { quiet: true });
    await this.scheduleAlarm();
  }

  private async startWake() {
    const pending = this.all<ResponseRow>("SELECT * FROM responses WHERE delivered_at IS NULL AND picked_up_at IS NULL AND delivery_note = 'waiting'");
    if (!pending.length) return;
    const agentId = this.meta("agent_id") ?? PRIMARY_AGENT;
    const { agent, hook } = await homeStub(this.env).wakeTarget(agentId);
    const method = agent?.wake_method ?? "checkin";
    const ids = pending.map((p) => p.id);
    const mark = (note: string) => this.sql.exec("UPDATE responses SET delivery_note = ? WHERE id IN (SELECT value FROM json_each(?))", note, JSON.stringify(ids));
    if (!hook) {
      mark(method === "none" ? "manual" : "checkin");
      return;
    }
    this.sql.exec("INSERT INTO deliveries (agent_id, response_ids, method, status, attempts, next_at, created_at) VALUES (?, ?, 'webhook', 'retrying', 0, ?, ?)",
      agentId, JSON.stringify(ids), now(), now());
    const id = this.one<{ id: number }>("SELECT last_insert_rowid() AS id")!.id;
    mark("sending");
    await this.attemptDelivery(id);
  }

  private async attemptDelivery(deliveryId: number) {
    const d = this.one<{ id: number; agent_id: string; response_ids: string; attempts: number }>("SELECT * FROM deliveries WHERE id = ?", deliveryId);
    if (!d) return;
    // Responses can leave while a wake-up waits to retry: their tack was deleted, expired or moved.
    const ids = (JSON.parse(d.response_ids) as number[]).filter((id) => this.one("SELECT 1 AS x FROM responses WHERE id = ?", id));
    if (!ids.length) {
      this.sql.exec("UPDATE deliveries SET status = 'failed', last_error = 'Its responses were removed' WHERE id = ?", deliveryId);
      return;
    }
    const { agent, hook } = await homeStub(this.env).wakeTarget(d.agent_id);
    // While this waited to retry, the agent stopped taking webhooks, started waiting for its key, or
    // lost the webhook it shared. Its responses wait the way startWake leaves them for such an agent.
    if (agent && !hook) {
      this.sql.exec("UPDATE deliveries SET status = 'failed', last_error = 'The agent no longer takes webhooks' WHERE id = ?", deliveryId);
      this.sql.exec("UPDATE responses SET delivery_note = ? WHERE id IN (SELECT value FROM json_each(?))", agent.wake_method === "none" ? "manual" : "checkin", JSON.stringify(ids));
      return;
    }
    const rows = ids.map((id) => this.responseView(id));
    const info = this.boardInfo();
    const result = agent && hook ? await deliverWake(this.env, agent, hook, info, rows, `${this.meta("id")}-${deliveryId}`) : { ok: false, error: "Agent no longer exists" };
    const attempts = d.attempts + 1;
    if (result.ok) {
      this.sql.exec("UPDATE deliveries SET status = 'delivered', attempts = ?, delivered_at = ?, last_error = NULL WHERE id = ?", attempts, now(), deliveryId);
      this.sql.exec("UPDATE responses SET delivered_at = ?, delivery_note = 'webhook' WHERE id IN (SELECT value FROM json_each(?))", now(), JSON.stringify(ids));
      this.log({ kind: "owner", id: "system", name: "Tack" }, hook!.id === agent!.id ? `woke ${agent!.name} by webhook` : `woke ${agent!.name} through ${hook!.name}'s webhook`, rows[0]?.tack_id ?? null);
    } else if (attempts >= RETRY_MS.length || !agent) {
      this.sql.exec("UPDATE deliveries SET status = 'failed', attempts = ?, last_error = ? WHERE id = ?", attempts, result.error ?? null, deliveryId);
      this.sql.exec("UPDATE responses SET delivery_note = 'failed' WHERE id IN (SELECT value FROM json_each(?))", JSON.stringify(ids));
    } else {
      this.sql.exec("UPDATE deliveries SET attempts = ?, next_at = ?, last_error = ? WHERE id = ?", attempts, now() + RETRY_MS[attempts - 1], result.error ?? null, deliveryId);
      this.sql.exec("UPDATE responses SET delivery_note = 'retrying' WHERE id IN (SELECT value FROM json_each(?))", JSON.stringify(ids));
    }
    await this.changed({ kind: "owner", id: "system", name: "Tack" }, rows[0]?.tack_id, { quiet: true });
  }

  /** The agent's webhook was just set up: wake it now for what never reached it. */
  async wakeUndelivered() {
    const undelivered = "delivered_at IS NULL AND picked_up_at IS NULL AND delivery_note IN ('checkin', 'manual', 'failed')";
    if (!this.one(`SELECT 1 AS x FROM responses WHERE ${undelivered} LIMIT 1`)) return;
    this.sql.exec(`UPDATE responses SET delivery_note = 'waiting' WHERE ${undelivered}`);
    this.setMeta("wake_due", String(now()));
    await this.scheduleAlarm();
  }

  /** "Remind Grok": wake the agent again for anything still waiting. */
  async remind(actor: Actor) {
    this.sql.exec("UPDATE responses SET delivery_note = 'waiting', delivered_at = NULL WHERE picked_up_at IS NULL");
    this.setMeta("wake_due", String(now()));
    this.log(actor, "asked for a reminder", null);
    await this.scheduleAlarm();
    return { ok: true };
  }

  deliveries(limit = 20) {
    return this.all("SELECT id, agent_id, method, status, attempts, last_error, created_at, delivered_at FROM deliveries ORDER BY id DESC LIMIT ?", limit);
  }
}

// ---- pure helpers -------------------------------------------------------------

/** Section changes an agent or the owner can make in one update_board. */
export interface SectionsPatch {
  sections?: string[];
  rename_sections?: Record<string, string>;
  delete_sections?: string[];
}

/** What Undo needs to put a deleted section back. */
export interface DeletedSection {
  name: string;
  index: number;
  tack_ids: string[];
}

function sectionNames(value: unknown, field: string): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.some((s) => typeof s !== "string")) throw bad(`${field} must be a list of names`);
  return [...new Set(value.map((s: string) => clip(s, 60)).filter(Boolean))];
}

function sectionRenames(value: unknown): [string, string][] {
  if (value === undefined || value === null) return [];
  if (typeof value !== "object" || Array.isArray(value) || Object.values(value).some((v) => typeof v !== "string")) {
    throw bad(`rename_sections maps each old name to a new one, such as {"Plan": "Days"}`);
  }
  return Object.entries(value as Record<string, string>).map(([from, to]) => {
    if (!clip(to, 60)) throw bad(`Give the section "${from}" a new name`);
    return [clip(from, 60), clip(to, 60)] as [string, string];
  }).filter(([from, to]) => from !== to);
}

interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
  by?: string;
}

function defaultEntry(kind: Kind, input: TackInput): string {
  if (input.entry) return cleanPath(input.entry);
  if (kind === "doc" || kind === "deck") return "index.md";
  if (kind === "file") return input.files?.[0]?.path ? cleanPath(input.files[0].path) : "file";
  return "index.html";
}

export function publicTack(t: TackRow) {
  return {
    id: t.id, kind: t.kind, title: t.title, section: t.section, version: t.version, entry: t.entry,
    data: t.data_json ? JSON.parse(t.data_json) : undefined,
    status: t.status_text && t.status_at && t.status_at > now() - hours(1) ? { text: t.status_text, by: t.status_by, at: t.status_at } : null,
    card: { summary: t.card_summary, ask: t.card_ask_open ? t.card_ask : null, ask_label: t.card_ask_open ? t.card_ask_label : null },
    bot: t.bot ?? null, created_by: t.created_by, created_at: t.created_at, updated_at: t.updated_at, expires_at: t.expires_at,
  };
}

function actorLabel(a: Actor) {
  return a.kind === "owner" ? (a.id === "system" ? a.name : "You") : a.name;
}

function clip(s: string, n: number) {
  return String(s ?? "").trim().slice(0, n);
}

function article(kind: Kind) {
  return { page: "a page", app: "an app", doc: "a doc", deck: "a deck", file: "a file", note: "a note", checklist: "a checklist", poll: "a poll", link: "a link" }[kind];
}

function lowerFirst(s: string) {
  return s ? s[0].toLowerCase() + s.slice(1) : s;
}

function summarize(type: string, data: unknown): string {
  if (data && typeof data === "object") {
    const d = data as Record<string, unknown>;
    const v = d.label ?? d.choice ?? d.option ?? d.text ?? d.comment ?? d.value;
    if (v !== undefined) return clip(`${type}: ${String(v)}`, 120);
  }
  return type;
}

export function bytesToB64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/**
 * Moves a tack to another board, keeping its versions, state and responses. Files go first, then the
 * tack, then it leaves the old board, so a failure part way leaves it where it was (or on both boards)
 * and running the move again finishes it.
 */
export async function transferTack(env: Env, fromId: string, tackId: string, toId: string, place: { section?: string | null; before?: string | null }, actor: Actor) {
  const from = boardStub(env, fromId);
  const to = boardStub(env, toId);
  const [src, dst] = await Promise.all([from.boardInfo(), to.boardInfo()]);
  const exp = await from.exportTack(tackId);
  const missing = new Set(await to.missingBlobs(exp.blobs.map((b) => b.hash)));
  for (const b of exp.blobs) {
    if (!missing.has(b.hash)) continue;
    if (!b.in_r2) {
      await to.importBlob(b.hash, await from.blobBody(b.hash), b.size);
      continue;
    }
    const obj = await env.FILES?.get(`${fromId}/${b.hash}`);
    if (!obj) throw notFound("One of this tack's files is missing from R2");
    const { readable, writable } = new FixedLengthStream(b.size);
    await Promise.all([obj.body.pipeTo(writable), env.FILES!.put(`${toId}/${b.hash}`, readable)]);
    await to.importBlob(b.hash, null, b.size);
  }
  const info = await to.importTack(exp, place, src.title, actor);
  await from.dropMovedTack(tackId, dst.title, actor);
  await homeStub(env).moveTackShares(tackId, toId);
  return info;
}
