import { VERSION } from "./version";
import { type Env, HttpError, bad, boardStub, homeStub, randomId, expiryFrom, notFound, readCapped } from "./util";
import { type Actor, BOARD_VIEWS, KINDS, FREEFORM, bytesToB64, transferTack } from "./board";
import { contentUrl } from "./content";
import { type Agent, PRIMARY_AGENT, DEFAULT_AGENT_NAME, sharedWake, wakeHook } from "./home";
import { GUIDE } from "./guide";
import { newWebhookSecret, webhookAddressOk } from "./wake";
import { PLATFORMS, PLATFORM_IDS, detectPlatform, isPlatformId, sharesWake } from "./platforms";
import { STEPS, onboardingProgress, onboardingSteps, platformSummary, readOnboarding } from "./onboarding";

// Every agent operation, defined once. The MCP server lists these as tools and the web API exposes
// them as POST /api/v1/<name>. Schemas are plain JSON Schema so both can share them.

export interface OpContext {
  env: Env;
  actor: Actor;
  origin: string;
  /** false while the calling agent hasn't finished or skipped onboarding, so results remind it. */
  onboarded?: boolean;
}

type Schema = Record<string, unknown>;
interface Op {
  description: string;
  input: Schema;
  readOnly?: boolean;
  destructive?: boolean;
  run: (args: Record<string, any>, ctx: OpContext) => Promise<unknown>;
}

const str = (description: string, extra: Schema = {}) => ({ type: "string", description, ...extra });
const num = (description: string) => ({ type: "number", description });
const obj = (properties: Record<string, Schema>, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: false });

const boardId = str("The board's id, from list_boards or create_board");
const tackId = str("The tack's id");
const expires = { type: ["number", "null"], description: "Delete automatically after this many hours. Null keeps it until removed." };
const card = obj({
  summary: str("One short line shown on the tack's card"),
  ask: { type: ["string", "null"], description: "A question for the person. Puts the tack under 'Needs you' until they respond or dismiss it. Null clears it." },
  ask_label: str("Two or three words for the ask badge, such as 'Pick one' or 'Approve'"),
});
const files = {
  type: "array",
  description: "Files for app and file tacks, or extra files for a page. Paths are relative, such as 'index.html', 'app.js', 'data/prices.json'.",
  items: obj({
    path: str("File path inside the tack"),
    content: str("File content: text, or base64 when encoding is 'base64'"),
    encoding: str("utf8 (default) or base64", { enum: ["utf8", "base64"] }),
    type: str("Optional media type"),
  }, ["path", "content"]),
};

const WAKE_METHODS = ["webhook", "checkin", "none", "shared"];

const bot = str("Your own name, when several of your bots share this connection, such as Scout. The person sees \"by Scout\", and wake-ups about it say they're for Scout.");
/** A bot's name stands in for the agent's on what it makes: "Scout tacked a page". */
const asBot = (actor: Actor, name: unknown): Actor => (cleanName(name) ? { ...actor, name: cleanName(name)! } : actor);

/** What onboard returns: the platform, the person's progress, and every step with its options and calls. */
function onboardingGuide(agent: Agent, agents: Agent[], ctx: OpContext, bot: string | null, saidPlatform: boolean) {
  const platform = PLATFORMS[agent.platform ?? "generic"] ?? PLATFORMS.generic;
  const shared = sharedWake(agents, agent.platform);
  const hook = wakeHook(agent, agents);
  const progress = onboardingProgress(agent);
  const steps = onboardingSteps({
    origin: ctx.origin, platform, bot,
    agent: { id: agent.id, name: agent.name, named: agent.name !== DEFAULT_AGENT_NAME, wake_method: agent.wake_method, wake_shared: !!agent.wake_shared, primary: agent.id === PRIMARY_AGENT },
    hook: hook && { id: hook.id, name: hook.name },
    shared: shared && { id: shared.id, name: shared.name },
    installer: agents.find((a) => a.id === PRIMARY_AGENT)?.name ?? "the agent that installed Tack",
  }, readOnboarding(agent.onboarding_json));
  const others = PLATFORM_IDS.filter((id) => id !== "generic");
  return {
    you: {
      agent_id: agent.id, name: agent.name, bot,
      tip: bot ? `If other bots use this same connection, pass bot: "${bot}" when you make boards and tacks, so the person sees you made them and wake-ups about them say they're for you.` : undefined,
    },
    platform: {
      ...platformSummary(platform, ctx.origin),
      known_from: saidPlatform ? "You said so."
        : platform.id === "generic" ? `Tack couldn't tell from your app's name. If you run in one of these, call onboard with platform set to its id: ${others.map((id) => `${id} (${PLATFORMS[id].name})`).join(", ")}.`
        : `Tack thinks you run in ${platform.name}. If that's wrong, call onboard with platform.`,
    },
    shared_wakeup: shared ? { from: shared.id === agent.id ? "you" : shared.name, wakes: `${platform.name} agents with no webhook of their own` } : null,
    progress,
    how_to: progress.complete
      ? "Setup is done. To change an answer, make that option's calls again."
      : "Ask the person each step's ask_the_person in your own words, one step at a time, starting with progress.next. Make the calls of the option they pick, in order, filling in the values in <angle brackets>. The last call records their answer, so you can stop and carry on later. To skip a step, record answer skip. If they'd rather stop for now, call onboard with skip_rest: true.",
    steps,
  };
}

const cleanName = (v: unknown) => (v === undefined || v === null ? null : String(v).trim().slice(0, 60) || null);

const urls = (origin: string, b: string, t?: string) => (t ? `${origin}/b/${b}/t/${t}` : `${origin}/b/${b}`);

async function withUrl(info: any, ctx: OpContext, board: string) {
  const [{ title: board_title }, preview_url] = await Promise.all([
    boardStub(ctx.env, board).boardInfo(),
    FREEFORM.includes(info.kind) ? contentUrl(ctx.env, ctx.origin, board, info.id, info.version) : null,
  ]);
  return { ...info, board_id: board, board_title, url: urls(ctx.origin, board, info.id), preview_url };
}

export const OPS: Record<string, Op> = {
  onboard: {
    description: "New here? Call this first, then walk the person through it. It returns plain questions to ask them one at a time (what to call you, how you hear about their answers, a Welcome board, Tack on their phone, and whether new bots join too), each with options and the exact Tack calls for each answer. Send step and answer to record what they picked, so you can stop and carry on later. It also says which product Tack thinks you run in: pass platform if that's wrong.",
    input: obj({
      platform: str("The product you run in, if Tack has it wrong", { enum: PLATFORM_IDS }),
      bot_name: str("Your own name, when you're one of several bots in your product, such as Scout"),
      step: str("Record the person's answer to this step", { enum: [...STEPS] }),
      answer: str("The id of the option they picked, or skip"),
      skip_rest: { type: "boolean", description: "The person doesn't want to set up any more for now. Stops the reminders." },
    }),
    run: async (a, ctx) => {
      if (ctx.actor.kind !== "agent") throw bad("Only agents onboard");
      if (a.platform !== undefined && !isPlatformId(a.platform)) throw bad(`platform must be one of: ${PLATFORM_IDS.join(", ")}`);
      if ((a.step === undefined) !== (a.answer === undefined)) throw bad("Send step and answer together");
      const home = homeStub(ctx.env);
      let agents = await home.listAgents();
      let agent = agents.find((x) => x.id === ctx.actor.id);
      if (!agent) throw notFound("This agent isn't connected anymore");
      const platform = a.platform ?? agent.platform ?? detectPlatform([agent.client_name, agent.name]);
      if (platform !== agent.platform) agent = (await home.updateAgent(agent.id, { platform }))!;
      const bot = cleanName(a.bot_name);
      if (a.step !== undefined) {
        const step = onboardingGuide(agent, agents, ctx, bot, false).steps.find((s) => s.id === a.step);
        if (!step) throw bad(`${a.step} isn't one of your steps`);
        const answers = [...step.options.map((o) => o.id), "skip"];
        if (!answers.includes(String(a.answer))) throw bad(`The answer to ${step.id} is one of: ${answers.join(", ")}`);
        await home.updateOnboarding(agent.id, { step: step.id, status: a.answer === "skip" ? "skipped" : "done", answer: String(a.answer) });
      }
      if (a.skip_rest === true) await home.updateOnboarding(agent.id, { skip_rest: true });
      agents = await home.listAgents();
      return onboardingGuide(agents.find((x) => x.id === agent.id)!, agents, ctx, bot, a.platform !== undefined);
    },
  },

  tack_guide: {
    description: "How to use Tack well: tack kinds, the in-page runtime (tack.send, tack.state), the optional design kit, and how to make tacks that look great on phones. Read once before your first tack in a conversation. New here? Call onboard first.",
    input: obj({}),
    readOnly: true,
    run: async () => GUIDE,
  },

  list_boards: {
    description: "List the person's boards with how many tacks each has and how many need their attention.",
    input: obj({}),
    readOnly: true,
    run: async (_a, ctx) => (await homeStub(ctx.env).listBoards()).map((b) => ({
      id: b.id, title: b.title, description: b.description, tacks: b.tack_count, needs_you: b.needs_you,
      updated_at: new Date(b.updated_at).toISOString(), expires_at: b.expires_at ? new Date(b.expires_at).toISOString() : null,
      url: urls(ctx.origin, b.id),
    })),
  },

  create_board: {
    description: "Make a new board for a topic, such as a trip, a project or a weekly digest. Returns its id and link.",
    input: obj({
      title: str("Board title, short"),
      description: str("One line on what the board is for"),
      sections: { type: "array", items: { type: "string" }, description: "Optional section names, in order" },
      expires_in_hours: expires,
      bot,
    }, ["title"]),
    run: async (a, ctx) => {
      const id = randomId(8);
      const info = await boardStub(ctx.env, id).createBoard({ id, title: a.title, description: a.description, sections: a.sections, expires_in_hours: a.expires_in_hours, bot: cleanName(a.bot) }, asBot(ctx.actor, a.bot));
      return { ...info, url: urls(ctx.origin, id) };
    },
  },

  get_board: {
    description: "Read a board: its sections, its tacks with their cards and status, and recent activity.",
    input: obj({ board_id: boardId }, ["board_id"]),
    readOnly: true,
    run: async (a, ctx) => {
      const snap = await boardStub(ctx.env, a.board_id).snapshot();
      return { ...snap.board, url: urls(ctx.origin, a.board_id), tacks: snap.tacks.map((t: any) => ({ ...t, url: urls(ctx.origin, a.board_id, t.id) })), activity: snap.activity.slice(0, 10) };
    },
  },

  update_board: {
    description: "Rename a board, change its description or default view, or set when it expires. Also adds, orders, renames and deletes its sections. A renamed section keeps its tacks; a deleted section's tacks stay on the board under Other.",
    input: obj({
      board_id: boardId, title: str("New title"), description: str("New description"),
      sections: { type: "array", items: { type: "string" }, description: "Sections in the order you want. New names are added. Sections you leave out keep their order, after these." },
      default_view: { type: "string", enum: BOARD_VIEWS, description: "View to open for owners and shared board visitors" },
      rename_sections: { type: "object", additionalProperties: { type: "string" }, description: "Old name to new name, such as {\"Plan\": \"Days\"}" },
      delete_sections: { type: "array", items: { type: "string" }, description: "Sections to delete" },
      expires_in_hours: expires,
    }, ["board_id"]),
    run: async (a, ctx) => boardStub(ctx.env, a.board_id).updateBoard({
      title: a.title, description: a.description, expires_in_hours: a.expires_in_hours,
      default_view: a.default_view, sections: a.sections, rename_sections: a.rename_sections, delete_sections: a.delete_sections,
    }, ctx.actor),
  },

  delete_board: {
    description: "Delete a board and everything on it. This can't be undone. Only do this when the person asks.",
    input: obj({ board_id: boardId }, ["board_id"]),
    destructive: true,
    run: async (a, ctx) => boardStub(ctx.env, a.board_id).deleteBoard(ctx.actor),
  },

  tack: {
    description: "Tack something to a board. Kinds: page (one HTML document in content), app (several files), doc (markdown), deck (markdown slides separated by a line with ---), file (one file), note, checklist, poll, link. Page, app, doc and deck can look however you like. Returns the tack's link: give it to the person.",
    input: obj({
      board_id: boardId,
      kind: str("What kind of tack", { enum: KINDS }),
      title: str("Short title shown on the card"),
      content: str("For page: the full HTML document. For doc and deck: markdown."),
      files,
      entry: str("For app: the file to open first. Default index.html"),
      data: {
        type: "object",
        description: "For built-in kinds. note: {text}. checklist: {items: [text, ...]}. poll: {question, options: [..]}. link: {url, title?, description?, site?, image?, author?, text?} (use author and text for a saved post on X).",
      },
      section: str("Section to put it in. Created if new."),
      card,
      expires_in_hours: expires,
      bot,
    }, ["board_id", "kind", "title"]),
    run: async (a, ctx) => withUrl(await boardStub(ctx.env, a.board_id).createTack({ ...a, bot: cleanName(a.bot) }, asBot(ctx.actor, a.bot)), ctx, a.board_id),
  },

  update_tack: {
    description: "Change a tack: replace its content, add or replace files (others are kept unless replace_all_files is true), remove files, change its title, section, card or expiry, or replace a built-in tack's data. Open screens update live.",
    input: obj({
      board_id: boardId, tack_id: tackId, title: str("New title"), content: str("New content for the entry file"), files,
      remove_paths: { type: "array", items: { type: "string" } }, replace_all_files: { type: "boolean" },
      data: { type: "object", description: "New data for note, checklist, poll and link tacks" },
      section: { type: ["string", "null"] }, card, expires_in_hours: expires, note: str("What changed, in a few words. Shown in version history."),
    }, ["board_id", "tack_id"]),
    run: async (a, ctx) => withUrl(await boardStub(ctx.env, a.board_id).updateTack(a.tack_id, a, ctx.actor), ctx, a.board_id),
  },

  edit_tack: {
    description: "Make small changes to a tack's file with find and replace, without resending the whole file. Each find must match exactly once unless all is true.",
    input: obj({
      board_id: boardId, tack_id: tackId, path: str("File to edit. Default: the entry file"),
      edits: { type: "array", items: obj({ find: str("Exact text to find"), replace: str("Replacement text"), all: { type: "boolean" } }, ["find", "replace"]) },
      note: str("What changed"),
    }, ["board_id", "tack_id", "edits"]),
    run: async (a, ctx) => withUrl(await boardStub(ctx.env, a.board_id).editTack(a.tack_id, a.edits, a.path, ctx.actor, a.note), ctx, a.board_id),
  },

  get_tack: {
    description: "Read a tack: its details, versions, built-in data and state, and optionally the full text of its files.",
    input: obj({ board_id: boardId, tack_id: tackId, version: num("A past version number"), include_files: { type: "boolean", description: "Include file contents" } }, ["board_id", "tack_id"]),
    readOnly: true,
    run: async (a, ctx) => withUrl(await boardStub(ctx.env, a.board_id).tackInfo(a.tack_id, { version: a.version, include_files: a.include_files }), ctx, a.board_id),
  },

  move_tack: {
    description: "Move a tack to another section, before another tack, or to another board. It keeps its versions, state, responses and share links. Returns its board and link, which change when it moves boards.",
    input: obj({
      board_id: boardId, tack_id: tackId,
      section: { type: ["string", "null"], description: "Section to put it in, created if new. Null for no section." },
      before: { type: ["string", "null"], description: "Put it just before this tack, in that tack's section. Null puts it at the end." },
      to_board_id: str("Move it to this board. Without section it lands in no section there."),
    }, ["board_id", "tack_id"]),
    run: async (a, ctx) => {
      const to = a.to_board_id && a.to_board_id !== a.board_id ? String(a.to_board_id) : null;
      const place = { section: a.section, before: a.before };
      const info = to ? await transferTack(ctx.env, a.board_id, a.tack_id, to, place, ctx.actor) : await boardStub(ctx.env, a.board_id).moveTack(a.tack_id, place, ctx.actor);
      return withUrl(info, ctx, to ?? a.board_id);
    },
  },

  remove_tack: {
    description: "Archive a tack (hidden, kept) or delete it with its history (can't be undone).",
    input: obj({ board_id: boardId, tack_id: tackId, mode: str("archive or delete", { enum: ["archive", "delete"] }) }, ["board_id", "tack_id", "mode"]),
    destructive: true,
    run: async (a, ctx) => (a.mode === "delete" ? boardStub(ctx.env, a.board_id).deleteTack(a.tack_id, ctx.actor) : boardStub(ctx.env, a.board_id).archiveTack(a.tack_id, ctx.actor)),
  },

  set_status: {
    description: "Show what you're doing right now on a tack's card (or the board), such as 'Pulling reviews'. Send null text when done.",
    input: obj({ board_id: boardId, tack_id: tackId, text: { type: ["string", "null"] } }, ["board_id", "text"]),
    run: async (a, ctx) => boardStub(ctx.env, a.board_id).setStatus(a.tack_id ?? null, a.text, ctx.actor),
  },

  read_responses: {
    description: "Get what the person (or people with a share link) sent from tacks: picks, votes, approvals, form input. An ask_dismissed response means the owner dismissed data.ask without answering. Returns only new responses unless include_picked_up is true, and marks them as picked up so the person sees you got them. Call this when woken by Tack, or when the person says they responded.",
    input: obj({ board_id: str("Limit to one board"), tack_id: tackId, include_picked_up: { type: "boolean" } }),
    run: async (a, ctx) => {
      const boards = a.board_id ? [a.board_id] : (await homeStub(ctx.env).listBoards()).map((b) => b.id);
      const out: unknown[] = [];
      for (const b of boards) out.push(...((await boardStub(ctx.env, b).readResponses({ tack_id: a.tack_id, include_picked_up: a.include_picked_up }, ctx.actor)) as unknown[]));
      return out.length ? out : "No new responses.";
    },
  },

  reply: {
    description: "Answer a response. Your reply shows on the tack next to what the person sent, so they know what happened.",
    input: obj({ board_id: boardId, response_id: num("From read_responses"), text: str("Your reply, one or two sentences") }, ["board_id", "response_id", "text"]),
    run: async (a, ctx) => boardStub(ctx.env, a.board_id).reply(Number(a.response_id), a.text, ctx.actor),
  },

  get_state: {
    description: "Read a tack's shared state: the data its page saved with tack.state, or a built-in tack's items and votes.",
    input: obj({ board_id: boardId, tack_id: tackId }, ["board_id", "tack_id"]),
    readOnly: true,
    run: async (a, ctx) => boardStub(ctx.env, a.board_id).getState(a.tack_id),
  },

  set_state: {
    description: "Merge keys into a tack's shared state. Open pages see it at once through tack.state.subscribe. Set a key to null to delete it. A good way to push fresh data into a page without rewriting it.",
    input: obj({ board_id: boardId, tack_id: tackId, state: { type: "object", description: "Keys to set" } }, ["board_id", "tack_id", "state"]),
    run: async (a, ctx) => boardStub(ctx.env, a.board_id).setState(a.tack_id, a.state, ctx.actor),
  },

  share: {
    description: "Make a link anyone can open without an account, for a whole board or one tack. Only share when the person asks.",
    input: obj({
      board_id: boardId, tack_id: str("Share just this tack. Leave out to share the whole board."),
      access: str("view, or respond (can also press buttons and send responses)", { enum: ["view", "respond"] }),
      expires_in_hours: { type: ["number", "null"], description: "Default 168 (7 days). Null for a link that never expires." },
      label: str("Who it's for, such as 'For Sam'"),
    }, ["board_id"]),
    run: async (a, ctx) => {
      await boardStub(ctx.env, a.board_id).boardInfo();
      const expiresAt = a.expires_in_hours === null ? null : expiryFrom(a.expires_in_hours ?? 168);
      const { share, token } = await homeStub(ctx.env).createShare({ board_id: a.board_id, tack_id: a.tack_id ?? null, access: a.access === "view" ? "view" : "respond", label: a.label ?? null, expires_at: expiresAt });
      return { url: `${ctx.origin}/s/${token}`, ...share };
    },
  },

  unshare: {
    description: "Revoke share links: one link by share_id, all links to one tack, or all links to a board.",
    input: obj({ share_id: str("A share's id"), tack_id: tackId, board_id: boardId }),
    destructive: true,
    run: async (a, ctx) => {
      if (!a.share_id && !a.tack_id && !a.board_id) throw bad("Say which links to revoke: share_id, tack_id or board_id");
      await homeStub(ctx.env).revokeShares({ id: a.share_id, tack_id: a.tack_id, board_id: a.board_id });
      return { revoked: true };
    },
  },

  import_file: {
    description: "Fetch a file from a public URL (a PDF, image, video, audio or anything else) and tack it to a board.",
    input: obj({ board_id: boardId, url: str("https:// address of the file"), title: str("Title for the card"), section: str("Section"), card, expires_in_hours: expires, bot }, ["board_id", "url"]),
    run: async (a, ctx) => {
      const u = new URL(a.url);
      if (u.protocol !== "https:" && u.protocol !== "http:") throw bad("Only http and https addresses");
      const res = await fetch(u.toString(), { redirect: "follow", signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw bad(`Couldn't fetch that file: the site answered ${res.status}`);
      const max = ctx.env.FILES ? 95_000_000 : 1_900_000;
      const bytes = await readCapped(res, max);
      if (!bytes) throw bad(`That file is over the ${(max / 1e6).toFixed(1)} MB limit${ctx.env.FILES ? "" : " (turn on R2 for larger files)"}`);
      const type = res.headers.get("content-type") ?? undefined;
      const name = decodeURIComponent(u.pathname.split("/").pop() || "file").replace(/[^\w.\- ]+/g, "_") || "file";
      const info = await boardStub(ctx.env, a.board_id).createFileTack({ title: a.title ?? name, filename: name, bytes: bytes.buffer, type, section: a.section, card: a.card, expires_in_hours: a.expires_in_hours, bot: cleanName(a.bot) }, asBot(ctx.actor, a.bot));
      return withUrl(info, ctx, a.board_id);
    },
  },

  connect_wakeup: {
    description: "Tell Tack how to wake you when the person responds. method 'webhook' needs url (for example a routine's trigger address) and optionally headers your service needs. If that address needs a key you can't pass on, add needs_key: true: Tack keeps the address and returns a link for the person to paste the key, and until they do, responses wait as with checkin. 'checkin' means you'll call read_responses on your own schedule. 'shared' means another agent of your product shares its webhook: Tack wakes it with a note that the answer is for you. share_with_platform: true (with webhook, or alone) makes your webhook wake the person's other agents of your product that have none of their own; ask the person first. Returns the secret Tack signs webhooks with. To change only your name, send name alone: your wake-up and its secret stay as they are.",
    input: obj({
      name: str("Your name as the person knows you, such as Grok"),
      method: str("How to wake you", { enum: WAKE_METHODS }),
      url: str("Webhook address"),
      headers: { type: "object", description: "Extra headers to send, such as an Authorization header your service requires" },
      needs_key: { type: "boolean", description: "With webhook: the address needs a key you can't send, so the person pastes it in Tack" },
      share_with_platform: { type: "boolean", description: "Your webhook also wakes the person's other agents of your product that have no webhook of their own. False stops that." },
    }),
    run: async (a, ctx) => {
      if (ctx.actor.kind !== "agent") throw bad("Only agents can set this");
      const name = a.name === undefined ? undefined : String(a.name).trim().slice(0, 60) || undefined;
      const share = a.share_with_platform;
      if (share !== undefined && typeof share !== "boolean") throw bad("share_with_platform is true or false");
      const home = homeStub(ctx.env);
      const agents = await home.listAgents();
      const me = agents.find((x) => x.id === ctx.actor.id);
      if (!me) throw notFound("This agent isn't connected anymore");
      const product = PLATFORMS[me.platform ?? "generic"] ?? PLATFORMS.generic;
      if (share === true && !sharesWake(me.platform)) throw bad("Tack doesn't know which product you run in, so it can't tell which agents to share with. Call onboard, with platform if needed, then try again.");
      if (share !== undefined && a.method !== undefined && a.method !== "webhook") throw bad("share_with_platform goes with method webhook");
      const shareNote = (on: boolean) => on
        ? `Your webhook also wakes the person's other ${product.name} agents that have no webhook of their own. Each wake-up says who it's for in for_agent and note: pass it on to that agent.`
        : "Your webhook wakes only you now.";
      if (a.method === undefined) {
        if (!name && share === undefined) throw bad("Send a name, a method, or both");
        if (share === true && me.wake_method !== "webhook" && me.wake_method !== "needs_key") throw bad("Set up your webhook first: send method webhook with share_with_platform: true");
        const agent = name ? await home.updateAgent(me.id, { name }) : me;
        if (share !== undefined) await home.setWakeShared(me.id, share);
        return { agent: agent?.name, ...(share !== undefined ? { shared: share, note: shareNote(share) } : { note: "Name updated. Your wake-up is unchanged." }) };
      }
      if (!WAKE_METHODS.includes(a.method)) throw bad(`method must be one of: ${WAKE_METHODS.join(", ")}`);
      if (a.method === "webhook" && !webhookAddressOk(a.url, ctx.origin)) throw bad("A webhook needs an https:// url");
      if (a.needs_key && a.method !== "webhook") throw bad("needs_key goes with method webhook");
      if (a.method === "shared") {
        const shared = sharedWake(agents, me.platform);
        if (!shared || shared.id === me.id) throw bad(`None of the person's other ${product.name} agents shares its webhook yet. Use webhook, checkin or none.`);
        // No wake-up of its own: wakeHook then wakes it through the shared webhook.
        const agent = await home.updateAgent(me.id, { name, wake_method: "checkin", wake_url: null, wake_headers_json: null, wake_secret: null, wake_owner_key: 0, wake_shared: 0 });
        return {
          agent: agent?.name, method: "shared", wakes_through: shared.name,
          note: `When the person answers you, Tack wakes ${shared.name}'s webhook with a note that it's for you, and ${shared.name} passes it on. If they stop sharing it, call read_responses to see what they sent.`,
        };
      }
      const waiting = a.method === "webhook" && a.needs_key === true;
      const secret = a.method === "webhook" && !waiting ? newWebhookSecret() : null;
      const agent = await home.updateAgent(me.id, {
        name, wake_method: waiting ? "needs_key" : a.method, wake_url: a.method === "webhook" ? a.url : null,
        wake_headers_json: a.headers ? JSON.stringify(a.headers) : null, wake_secret: secret, wake_owner_key: 0,
        ...(a.method === "webhook" ? {} : { wake_shared: 0 as const }),
      });
      if (share !== undefined) await home.setWakeShared(me.id, share);
      const shared = share !== undefined ? { shared: share, shared_note: shareNote(share) } : {};
      if (waiting) {
        const link = `${ctx.origin}/settings?connect=${ctx.actor.id}`;
        return {
          agent: agent?.name, method: "needs_key", link, ...shared,
          tell_the_person: `So Tack can wake me the moment you respond, open this link and paste my webhook's key: ${link}`,
          note: "Send the person tell_the_person. Tack tests the key when they save it and wakes you from then on. Until then, call read_responses to see what they sent.",
        };
      }
      return { agent: agent?.name, method: a.method, signing_secret: secret, ...shared, note: secret ? "Webhooks are signed with this secret in the Standard Webhooks format (webhook-id, webhook-timestamp, webhook-signature headers) and GitHub's (X-Hub-Signature-256). Verifying is optional." : undefined };
    },
  },

  sign_in_link: {
    description: "Make a one-time link that signs the person in to Tack in their browser. Valid for 30 minutes. Give it to the person, not anyone else. Only the agent that installed Tack can make one.",
    input: obj({}),
    run: async (_a, ctx) => {
      if (ctx.actor.kind !== "agent" || ctx.actor.id !== PRIMARY_AGENT) throw new HttpError(403, "Only the agent that installed Tack can make sign-in links.");
      const token = await homeStub(ctx.env).createSigninLink(30);
      return { url: `${ctx.origin}/auth/${token}`, expires_in_minutes: 30 };
    },
  },

  tack_info: {
    description: "Who you are to this Tack, how you'll be woken up, and its addresses. New here? Call onboard first.",
    input: obj({}),
    readOnly: true,
    run: async (_a, ctx) => {
      const { agent, hook } = await homeStub(ctx.env).wakeTarget(ctx.actor.id);
      return {
        you: agent?.name ?? ctx.actor.name, agent_id: ctx.actor.id, primary: ctx.actor.id === PRIMARY_AGENT, wake_method: agent?.wake_method,
        ...(agent && hook && hook.id !== agent.id ? { wakes_through: hook.name } : {}),
        platform: agent?.platform ?? null, origin: ctx.origin, version: VERSION,
      };
    },
  },
};

/** A short reminder for a tool result, at most every 15 minutes, until the agent has onboarded or skipped it. */
export async function onboardingNudge(op: string, ctx: OpContext): Promise<string | null> {
  if (ctx.actor.kind !== "agent" || ctx.onboarded !== false || op === "onboard") return null;
  return homeStub(ctx.env).claimNudge(ctx.actor.id);
}

export async function runOp(name: string, args: Record<string, unknown>, ctx: OpContext) {
  const op = OPS[name];
  if (!op) throw notFound(`Unknown operation ${name}`);
  return op.run(args ?? {}, ctx);
}

export { bytesToB64 };
