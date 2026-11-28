import { type Platform, type PlatformId, PLATFORMS } from "./platforms";

// Onboarding: the steps an agent walks the person through after it connects. Each step is a plain
// question, options with the exact Tack calls for each answer, and the call that records the answer.
// What the person answered is kept per agent in agents.onboarding_json.

export const STEPS = ["name", "wake", "welcome", "phone", "future_bots"] as const;
export type StepId = (typeof STEPS)[number];

export interface OnboardingState {
  steps: Partial<Record<StepId, { status: "done" | "skipped"; answer: string; at: number }>>;
  skipped_at?: number; // the person skipped the rest
  nudged_at?: number; // the last reminder in a tool result
}

export function readOnboarding(json: string | null): OnboardingState {
  try {
    const raw = JSON.parse(json ?? "null");
    if (raw && typeof raw === "object" && raw.steps && typeof raw.steps === "object") return raw as OnboardingState;
  } catch { /* treated as not started */ }
  return { steps: {} };
}

const profile = (id: PlatformId | null) => PLATFORMS[id ?? "generic"] ?? PLATFORMS.generic;

/** future_bots only makes sense where a bot can leave a rule that new bots follow. */
const offersFutureBots = (p: Platform) => p.has_multiple_bots !== false && p.has_shared_memory !== false;

export const stepsFor = (p: Platform): StepId[] => STEPS.filter((s) => s !== "future_bots" || offersFutureBots(p));

export function onboardingProgress(agent: { platform: PlatformId | null; onboarding_json: string | null }) {
  const steps = stepsFor(profile(agent.platform));
  const state = readOnboarding(agent.onboarding_json);
  const answered = steps.filter((s) => state.steps[s]).length;
  return {
    answered,
    total: steps.length,
    complete: !!state.skipped_at || answered === steps.length,
    next: state.skipped_at ? null : steps.find((s) => !state.steps[s]) ?? null,
  };
}

export type Progress = ReturnType<typeof onboardingProgress>;

export const nudgeText = (p: Progress) =>
  `New here? Call onboard to set up Tack with the person (${p.total - p.answered} of ${p.total} steps left). To stop these reminders, call onboard with skip_rest: true.`;

// ---- the steps ---------------------------------------------------------------------------

interface Call {
  op: string;
  args: Record<string, unknown>;
}

interface Option {
  id: string;
  label: string;
  recommended?: true;
  reason?: string;
  how?: string;
  tell_the_person?: string;
  save_to_memory?: string;
  calls: Call[];
}

export interface Step {
  id: StepId;
  status: "todo" | "done" | "skipped";
  answer?: string;
  ask_the_person: string;
  now?: string;
  check_first?: string;
  note?: string;
  options: Option[];
}

/** What the steps are built from. hook is the agent whose webhook wakes this one, if any. */
export interface OnboardingInput {
  origin: string;
  platform: Platform;
  agent: { id: string; name: string; named: boolean; wake_method: string; wake_shared: boolean; primary: boolean };
  hook: { id: string; name: string } | null;
  shared: { id: string; name: string } | null;
  bot: string | null;
  installer: string;
}

const record = (step: StepId, answer: string): Call => ({ op: "onboard", args: { step, answer } });

/** Marks the first option as recommended, with its reason. */
function pick(options: (Option | null | false)[], recommended: string, reason: string): Option[] {
  const list = options.filter((o): o is Option => !!o);
  const chosen = list.find((o) => o.id === recommended) ?? list[list.length - 1];
  return list.map((o) => (o === chosen ? { ...o, recommended: true, reason } : o));
}

function nameStep(x: OnboardingInput): Omit<Step, "status"> {
  const suggestion = x.bot ?? (x.agent.named ? x.agent.name : x.platform.id !== "generic" ? x.platform.name : null);
  const name = (n: string, answer: string): Call[] => [{ op: "connect_wakeup", args: { name: n } }, record("name", answer)];
  return {
    id: "name",
    ask_the_person: "What should Tack call me?",
    now: `Tack calls you ${x.agent.name}.`,
    note: x.platform.has_multiple_bots !== false
      ? `If other bots share this connection with you, pick a name for all of them, such as ${x.platform.id === "generic" ? "the app's name" : x.platform.name}, and pass bot with your own name when you make boards and tacks.`
      : undefined,
    options: pick([
      !!suggestion && { id: "suggested", label: suggestion, calls: name(suggestion, "suggested") },
      { id: "other", label: "Another name", calls: name("<the name they pick>", "other") },
    ], suggestion ? "suggested" : "other", suggestion ? `It's the name you already know me by, and it shows on everything I tack.` : "It shows on everything I tack, so pick one you'll recognize."),
  };
}

function wakeStep(x: OnboardingInput): Omit<Step, "status"> {
  const { webhook, checkin } = x.platform.wake;
  const own = x.agent.wake_method === "webhook" || x.agent.wake_method === "needs_key";
  const borrowed = !own && x.shared && x.shared.id !== x.agent.id ? x.shared : null;
  const several = x.platform.has_multiple_bots !== false && x.platform.id !== "generic";
  const connect = (args: Record<string, unknown>, answer: string): Call[] => [{ op: "connect_wakeup", args }, record("wake", answer)];
  const now = x.agent.wake_method === "none" ? "You're only woken when the person asks."
    : x.hook && x.hook.id !== x.agent.id ? `Tack wakes you through ${x.hook.name}'s webhook.`
    : x.agent.wake_method === "webhook" ? `Tack wakes you by your own webhook${x.agent.wake_shared ? `, and wakes your other ${x.platform.name} agents through it` : ""}.`
    : x.agent.wake_method === "needs_key" ? "Your webhook is waiting for the person to paste its key."
    : "Tack waits for you to check in.";
  const recommended = own ? "keep" : borrowed ? "shared" : webhook.can === "yes" ? "webhook" : checkin.can === "yes" ? "checkin" : "none";
  const reasons: Record<string, string> = {
    keep: "It already works. Setting it up again would mean pasting its key again.",
    shared: `${borrowed?.name}'s webhook already wakes your ${x.platform.name} agents and says who each answer is for, so there's nothing to set up.`,
    webhook: "I can act the moment you answer.",
    checkin: "It works without a webhook. Your answers wait up to 30 minutes.",
    none: "It always works. If I find I can be woken another way, I'll offer it.",
  };
  return {
    id: "wake",
    ask_the_person: "When you answer something on Tack, how should I hear about it?",
    now,
    options: pick([
      own && { id: "keep", label: "Keep it as it is", calls: [record("wake", "keep")] },
      own && several && x.agent.wake_method === "webhook" && !x.agent.wake_shared && {
        id: "share", label: `Keep it, and wake all your ${x.platform.name} agents through it`,
        how: `Tack then wakes your webhook for the person's other ${x.platform.name} agents that have no webhook of their own. Each wake-up says who it's for: pass it on to that bot.`,
        calls: connect({ share_with_platform: true }, "share"),
      },
      borrowed && {
        id: "shared", label: `Right away, through ${borrowed.name}'s wake-up`,
        how: `Each wake-up names the agent it's for, and ${borrowed.name} passes yours on to you. If the person stops sharing it, check in with read_responses instead.`,
        calls: connect({ method: "shared" }, "shared"),
      },
      webhook.can !== "no" && {
        id: "webhook", label: "Right away",
        how: (webhook.can === "unknown" ? "First check whether a webhook can start you. " : "") + webhook.how
          + (several ? ` Ask the person whether it should also wake all their ${x.platform.name} agents. If yes, add share_with_platform: true.` : ""),
        calls: connect({ method: "webhook", url: "<your webhook address>", ...(x.platform.webhook_needs_key ? { needs_key: true } : {}) }, "webhook"),
      },
      checkin.can !== "no" && { id: "checkin", label: "Every 30 minutes or so", how: checkin.how, calls: connect({ method: "checkin" }, "checkin") },
      { id: "none", label: "Only when you ask me", how: "Tack keeps what the person sends until they tell you in chat to look.", calls: connect({ method: "none" }, "none") },
    ], recommended, reasons[recommended]),
  };
}

function welcomeStep(x: OnboardingInput): Omit<Step, "status"> {
  const bot = x.bot ? { bot: x.bot } : {};
  return {
    id: "welcome",
    ask_the_person: "Want a Welcome board showing what I can do?",
    options: pick([
      {
        id: "yes", label: "Yes",
        how: "Read tack_guide, make the board with one page that shows what you can do with Tack, then send the person the board's link.",
        calls: [
          { op: "tack_guide", args: {} },
          { op: "create_board", args: { title: "Welcome", description: `What ${x.bot ?? x.agent.name} can do with Tack`, ...bot } },
          { op: "tack", args: { board_id: "<id from create_board>", kind: "page", title: "What I can do", content: "<a short page you design>", ...bot } },
          record("welcome", "yes"),
        ],
      },
      { id: "no", label: "Not now", calls: [record("welcome", "no")] },
    ], "yes", "It's the quickest way to see what Tack is for."),
  };
}

function phoneStep(x: OnboardingInput): Omit<Step, "status"> {
  const signIn = x.agent.primary ? "I'll send you a sign-in link" : `ask ${x.installer} for a sign-in link`;
  return {
    id: "phone",
    ask_the_person: "Want Tack on your phone's home screen?",
    options: pick([
      {
        id: "yes", label: "Yes, show me how",
        tell_the_person: `On iPhone: open ${x.origin} in Safari, tap Share, then Add to Home Screen. The home-screen app signs in on its own: ${signIn}, copy it, and paste it into the box on its sign-in screen. On Android: open ${x.origin} in Chrome, tap ⋮, then Add to Home screen or Install app.`,
        how: x.agent.primary ? "If they use an iPhone, call sign_in_link and send them the link to paste." : undefined,
        calls: [record("phone", "yes")],
      },
      { id: "no", label: "Not now", calls: [record("phone", "no")] },
    ], "yes", "Tack opens like an app, and you see what needs you at a glance."),
  };
}

function futureBotsStep(x: OnboardingInput): Omit<Step, "status"> {
  const unsure = x.platform.has_multiple_bots === null || x.platform.has_shared_memory === null;
  const memory = x.platform.id === "generic" ? "your shared memory" : `${x.platform.name}'s shared memory`;
  return {
    id: "future_bots",
    ask_the_person: "Should every new bot you make join Tack too?",
    check_first: unsure ? "Ask this only if you can make other bots and save a rule they all follow. If you can't, record answer skip." : undefined,
    options: pick([
      {
        id: "yes", label: "Yes",
        how: `Save save_to_memory to ${memory}, word for word.`,
        save_to_memory: `Any new bot connects to Tack (${x.origin}/mcp) and calls \`onboard\` first.`,
        calls: [record("future_bots", "yes")],
      },
      { id: "no", label: "No", calls: [record("future_bots", "no")] },
    ], "yes", "Each new bot then sets itself up, so you never connect one by hand."),
  };
}

const BUILD: Record<StepId, (x: OnboardingInput) => Omit<Step, "status">> = {
  name: nameStep, wake: wakeStep, welcome: welcomeStep, phone: phoneStep, future_bots: futureBotsStep,
};

/** Every step that applies to this agent, in order, with what the person already answered. */
export function onboardingSteps(x: OnboardingInput, state: OnboardingState): Step[] {
  return stepsFor(x.platform).map((id) => {
    const done = state.steps[id];
    const { id: _, ...step } = BUILD[id](x);
    return { id, status: done ? done.status : "todo", ...(done ? { answer: done.answer } : {}), ...step };
  });
}

/** The platform as the agent sees it: its addresses filled in. */
export function platformSummary(p: Platform, origin: string) {
  const fill = (s: string) => s.replaceAll("{mcp}", `${origin}/mcp`).replaceAll("{api}", `${origin}/api/v1`);
  return {
    id: p.id, name: p.name, connects: p.connects, setup: p.setup.map(fill), wake: p.wake,
    has_shared_memory: p.has_shared_memory, has_multiple_bots: p.has_multiple_bots, notes: p.notes, sources: p.sources,
  };
}
