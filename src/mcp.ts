import { OPS, runOp, onboardingNudge, type OpContext } from "./ops";
import { INSTRUCTIONS } from "./guide";
import { HttpError, homeStub } from "./util";
import { contentOrigin } from "./content";
import { CARD_HTML, CARD_URI, PREVIEW_META, cardResource } from "./card";
import { VERSION } from "./version";

// A small, stateless MCP server over Streamable HTTP. Every request is a JSON-RPC message
// (or batch) sent with POST; replies are plain JSON. No sessions, no SSE. Keeping it this small
// keeps the whole Worker small enough to install in one API call.

const SUPPORTED = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

// Tools that make or change a tack show the MCP Apps card. The legacy flat key is kept, as the
// ext-apps SDK does, for hosts that predate _meta.ui.
const CARD_TOOLS = new Set(["tack", "update_tack", "edit_tack", "import_file"]);
const CARD_TOOL_META = { ui: { resourceUri: CARD_URI }, "ui/resourceUri": CARD_URI };

interface RpcMessage {
  jsonrpc: "2.0";
  id?: string | number | null;
  method?: string;
  params?: Record<string, any>;
}

const TITLES: Record<string, string> = {
  onboard: "Set up Tack with the person", tack_guide: "Read the Tack guide", list_boards: "List boards", create_board: "Make a board", get_board: "Read a board",
  update_board: "Change a board", delete_board: "Delete a board", tack: "Tack something to a board", update_tack: "Change a tack",
  edit_tack: "Edit a tack's file", get_tack: "Read a tack", move_tack: "Move a tack", remove_tack: "Archive or delete a tack",
  set_status: "Show what you're doing", read_responses: "Read responses", reply: "Reply to a response", get_state: "Read a tack's state",
  set_state: "Update a tack's state", share: "Make a share link", unshare: "Revoke share links", import_file: "Import a file",
  connect_wakeup: "Set how Tack wakes you", sign_in_link: "Make a sign-in link", tack_info: "About this Tack",
};

export async function handleMcp(request: Request, ctx: OpContext): Promise<Response> {
  if (request.method !== "POST") {
    return new Response("This MCP server takes POST requests only.", { status: 405, headers: { allow: "POST" } });
  }
  let body: RpcMessage | RpcMessage[];
  try {
    body = await request.json();
  } catch {
    return rpcJson(error(null, -32700, "Parse error"));
  }
  const batch = Array.isArray(body);
  const messages = batch ? (body as RpcMessage[]) : [body as RpcMessage];
  const replies = (await Promise.all(messages.map((m) => handleOne(m, ctx)))).filter((r) => r !== null);
  if (!replies.length) return new Response(null, { status: 202 });
  return rpcJson(batch ? replies : replies[0]);
}

async function handleOne(msg: RpcMessage, ctx: OpContext): Promise<unknown | null> {
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    return msg && "id" in msg ? error(msg.id ?? null, -32600, "Invalid request") : null;
  }
  const isNotification = msg.id === undefined;
  try {
    const result = await dispatch(msg.method, msg.params ?? {}, ctx);
    return isNotification ? null : { jsonrpc: "2.0", id: msg.id, result };
  } catch (e) {
    if (isNotification) return null;
    if (e instanceof RpcError) return error(msg.id!, e.code, e.message);
    return error(msg.id!, -32603, e instanceof Error ? e.message : String(e));
  }
}

class RpcError extends Error {
  constructor(public code: number, message: string) {
    super(message);
  }
}

async function dispatch(method: string, params: Record<string, any>, ctx: OpContext): Promise<unknown> {
  switch (method) {
    case "initialize": {
      const requested = String(params.protocolVersion ?? "");
      const client = String(params.clientInfo?.title || params.clientInfo?.name || "").trim().slice(0, 60);
      if (client && ctx.actor.kind === "agent") await homeStub(ctx.env).noteClient(ctx.actor.id, client).catch(() => {});
      return {
        protocolVersion: SUPPORTED.includes(requested) ? requested : SUPPORTED[0],
        capabilities: { tools: { listChanged: false }, resources: {}, extensions: { "io.modelcontextprotocol/ui": {} } },
        serverInfo: { name: "tack", title: "Tack", version: VERSION },
        instructions: INSTRUCTIONS,
      };
    }
    case "ping":
      return {};
    case "notifications/initialized":
    case "notifications/cancelled":
      return {};
    case "tools/list":
      return {
        tools: Object.entries(OPS).map(([name, op]) => ({
          name,
          title: TITLES[name],
          description: op.description,
          inputSchema: op.input,
          annotations: { title: TITLES[name], readOnlyHint: !!op.readOnly, destructiveHint: !!op.destructive, openWorldHint: name === "import_file" },
          ...(CARD_TOOLS.has(name) ? { _meta: CARD_TOOL_META } : {}),
        })),
      };
    case "tools/call": {
      const name = String(params.name ?? "");
      if (!OPS[name]) throw new RpcError(-32602, `Unknown tool: ${name}`);
      try {
        const raw = await runOp(name, params.arguments ?? {}, ctx);
        // preview_url is a signed link that can't be revoked. It goes to the card through _meta,
        // which MCP Apps hosts pass to the UI but not to the model, so agents share tacks with share().
        const isObject = !!raw && typeof raw === "object" && !Array.isArray(raw);
        const { preview_url, ...visible } = isObject ? (raw as Record<string, unknown>) : { preview_url: undefined };
        // Until the agent onboards: a field on an object result, or a line after any other.
        const onboarding = await onboardingNudge(name, ctx);
        const result = isObject ? { ...visible, ...(onboarding ? { onboarding } : {}) } : raw;
        const text = typeof result === "string" ? result : JSON.stringify(result, null, 2);
        return {
          content: [{ type: "text", text }, ...(onboarding && !isObject ? [{ type: "text", text: onboarding }] : [])],
          ...(isObject ? { structuredContent: result } : {}),
          ...(preview_url ? { _meta: { [PREVIEW_META]: preview_url } } : {}),
        };
      } catch (e) {
        // Tool errors go back to the model as readable text so it can correct itself.
        const message = e instanceof HttpError || e instanceof Error ? e.message : String(e);
        return { content: [{ type: "text", text: message }], isError: true };
      }
    }
    case "resources/list":
      return { resources: [cardResource(contentOrigin(ctx.env, ctx.origin))] };
    case "resources/templates/list":
      return { resourceTemplates: [] };
    case "resources/read": {
      if (params.uri !== CARD_URI) throw new RpcError(-32002, `Resource not found: ${params.uri}`);
      const { uri, mimeType, _meta } = cardResource(contentOrigin(ctx.env, ctx.origin));
      return { contents: [{ uri, mimeType, text: CARD_HTML, _meta }] };
    }
    case "prompts/list":
      return { prompts: [] };
    default:
      throw new RpcError(-32601, `Method not found: ${method}`);
  }
}

function error(id: string | number | null, code: number, message: string) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

function rpcJson(data: unknown) {
  return new Response(JSON.stringify(data), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
}
