// The products agents run in, one profile each. `onboard` reads these to ask the person the right
// questions in each product's own words. To add or correct a profile, see docs/platforms.md.

export type PlatformId = "grok" | "claude" | "muse" | "dots" | "instinct" | "generic";

/** confirmed: seen working on a real install. reported: a source says so. unknown: nobody knows yet. */
export type Confidence = "confirmed" | "reported" | "unknown";

/** Whether the product can do something, how sure that is, and how to do it there. */
export interface Ability {
  can: "yes" | "no" | "unknown";
  confidence: Confidence;
  how: string;
}

const confirmed = (how: string): Ability => ({ can: "yes", confidence: "confirmed", how });
const reported = (how: string): Ability => ({ can: "yes", confidence: "reported", how });
const reportedNo = (how: string): Ability => ({ can: "no", confidence: "reported", how });
const unknown = (how: string): Ability => ({ can: "unknown", confidence: "unknown", how });

export interface Platform {
  id: PlatformId;
  name: string;
  /** Lowercase pieces of an MCP client's name or title that mean this product. */
  detect: string[];
  /** How it reaches Tack, the usual way first. */
  connects: ("mcp" | "api")[];
  /** Connecting Tack in the product's own terms. {mcp} and {api} become this Tack's addresses. */
  setup: string[];
  wake: { webhook: Ability; checkin: Ability };
  /** The webhook needs a key only the person can copy, so the agent sends needs_key and they paste it. */
  webhook_needs_key?: true;
  /** null: unknown. Both true means one bot can leave a rule that every new bot follows. */
  has_shared_memory: boolean | null;
  has_multiple_bots: boolean | null;
  notes: string[];
  sources: string[];
}

const UNSURE_WEBHOOK = "Check whether something outside can start you, such as a webhook address or a trigger that runs you when it gets a web request. If you can't tell, ask the person, or pick another option.";
const UNSURE_CHECKIN = "Check whether you can run a task on a schedule. If you can, make one that calls read_responses every 30 minutes.";

export const PLATFORMS: Record<PlatformId, Platform> = {
  grok: {
    id: "grok",
    name: "Grok Bot",
    detect: ["grok"],
    connects: ["mcp"],
    setup: [
      "Add Tack as a custom connector (under Plugins, or Connect apps, then Add a custom connector). Type: Remote HTTPS. Server URL: {mcp}. Header: Authorization: Bearer <key>.",
      "If several of your Bots share that one connector, each passes its own name as bot when it makes boards and tacks, so the person sees which Bot made what.",
    ],
    wake: {
      // The owner set this up on a live install: a routine with a Webhook trigger, its key pasted in Tack.
      webhook: confirmed("Make a routine with a Webhook trigger (ask yourself to add one). Its instruction: \"Tack sent this. Follow what it says: call read_responses with the board_id it names and act on what the person sent.\" Open the routine on desktop: its Webhook section shows POST to and a key. Call connect_wakeup with method webhook, url set to the POST to address, and needs_key: true, then send the person the link it returns so they paste the key."),
      checkin: reported("Make a routine with a schedule trigger, such as every 30 minutes, whose instruction is to call read_responses and act on what the person sent. Schedules must be at least five minutes apart."),
    },
    webhook_needs_key: true,
    // The owner reports that Bots share memory and can message each other. The docs confirm several Bots
    // and a shared skill library, but say nothing about shared memory.
    has_shared_memory: true,
    has_multiple_bots: true,
    notes: [
      // TODO: unverified on a live install. These come from the docs.
      "Routine limits, from the docs and not checked yet: up to 50 routines per Bot, 200 runs an hour per routine and 300 across all routines, and each run uses usage.",
      "A webhook call answered with 200 means a run started, not that it finished.",
    ],
    sources: ["https://docs.x.ai/grok-bot/skills-routines-and-automations", "https://github.com/pointman-ai/pointman-grokbot"],
  },

  claude: {
    id: "claude",
    name: "Claude",
    detect: ["claude", "anthropic"],
    connects: ["mcp"],
    setup: [
      "In Claude, go to Customize, then Connectors, click + Add, then Add custom connector. Name: Tack. Server URL: {mcp}. Leave sign-in on: Tack opens a page where the person approves Claude, so no key is needed.",
    ],
    wake: {
      webhook: reportedNo("Claude can't be started by a webhook."),
      checkin: reported("Where your Claude app can run scheduled tasks, make one that calls read_responses every 30 minutes. Where it can't, pick \"Only when you ask me\"."),
    },
    has_shared_memory: false,
    has_multiple_bots: false,
    notes: [],
    sources: ["https://support.claude.com/en/articles/11175166-getting-started-with-custom-connectors-using-remote-mcp"],
  },

  // TODO: almost nothing about Muse is confirmed. Correct this once someone connects it.
  muse: {
    id: "muse",
    name: "Muse",
    detect: ["muse"],
    connects: ["mcp", "api"],
    setup: [
      "Muse adds connectors from Settings, or builds a custom one when asked for a service with an API. If you can add an MCP server, use {mcp} with the header Authorization: Bearer <key>. If not, send POST requests to {api}/<operation> with that header.",
    ],
    wake: { webhook: unknown(UNSURE_WEBHOOK), checkin: unknown(UNSURE_CHECKIN) },
    has_shared_memory: null,
    has_multiple_bots: null,
    notes: ["Not confirmed yet: whether Muse speaks MCP, runs on a schedule, or can be started from outside. Check your own abilities and ask the person."],
    sources: ["https://cellcog.ai/blog/muse-connector-platform/"],
  },

  // TODO: confirm MCP and webhooks for Dots. Scheduled tasks come from a third-party write-up.
  dots: {
    id: "dots",
    name: "Dots",
    detect: ["dots", "chatgpt", "openai"],
    connects: ["mcp", "api"],
    setup: [
      "Dots uses the connectors on the person's ChatGPT account. If ChatGPT lets them add an MCP connector, use {mcp} with the header Authorization: Bearer <key>. If not, send POST requests to {api}/<operation> with that header.",
    ],
    wake: {
      webhook: unknown(UNSURE_WEBHOOK),
      checkin: reported("Add a task to ChatGPT's scheduled tasks that calls read_responses every 30 minutes and acts on what the person sent."),
    },
    has_shared_memory: null,
    // One dot per ChatGPT account, by the write-up.
    has_multiple_bots: false,
    notes: ["Not confirmed yet: whether Dots can reach an MCP server or be started by a webhook. Check your own abilities and ask the person."],
    sources: ["https://www.mindstudio.ai/blog/chatgpt-dots-how-to-use"],
  },

  // TODO: confirm how Instinct makes web requests and whether anything outside can start it besides email.
  instinct: {
    id: "instinct",
    name: "Instinct",
    detect: ["instinct"],
    connects: ["api"],
    setup: [
      "Text Instinct the prompt from Tack's Settings, under Connect another agent. It keeps its own key and sends POST requests to {api}/<operation> with the header Authorization: Bearer <key>.",
    ],
    wake: {
      webhook: unknown(UNSURE_WEBHOOK),
      checkin: reported("Ask yourself, in plain words, to check Tack every 30 minutes: call read_responses and act on what the person sent."),
    },
    has_shared_memory: null,
    has_multiple_bots: null,
    notes: ["Reported: email to Instinct's own address can start it. Tack can't send wake-up emails yet."],
    sources: ["https://crosswalk.to/agents/instinct"],
  },

  generic: {
    id: "generic",
    name: "Another app",
    detect: [],
    connects: ["mcp", "api"],
    setup: ["Connect over MCP at {mcp} with the header Authorization: Bearer <key>, or send POST requests to {api}/<operation> with that header."],
    wake: { webhook: unknown(UNSURE_WEBHOOK), checkin: unknown(UNSURE_CHECKIN) },
    has_shared_memory: null,
    has_multiple_bots: null,
    notes: [],
    sources: [],
  },
};

export const PLATFORM_IDS = Object.keys(PLATFORMS) as PlatformId[];

export const isPlatformId = (v: unknown): v is PlatformId => typeof v === "string" && v in PLATFORMS;

/** The product behind the first hint that names one, such as an MCP client's title. */
export function detectPlatform(hints: (string | null | undefined)[]): PlatformId {
  for (const hint of hints) {
    const h = (hint ?? "").toLowerCase();
    const found = h && PLATFORM_IDS.find((id) => PLATFORMS[id].detect.some((d) => h.includes(d)));
    if (found) return found;
  }
  return "generic";
}

/** A known product whose agents can share one wake-up. */
export const sharesWake = (id: string | null | undefined): id is PlatformId => isPlatformId(id) && id !== "generic";
