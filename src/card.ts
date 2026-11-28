import { VERSION } from "./version";
// The MCP Apps card (io.modelcontextprotocol/ui, spec 2026-01-26): a ui:// resource hosts render
// inline in chat for tools that make or change a tack. It reads the tool result's
// structuredContent, shows the tack's live preview, title, board and question, and opens the tack
// through the host. Hosts without MCP Apps never fetch it and keep the text result.

export const CARD_URI = "ui://tack/card";
/** The result _meta key holding the signed preview link, seen by the card and not by the model. */
export const PREVIEW_META = "tack/preview_url";
export const CARD_MIME = "text/html;profile=mcp-app";

/** The resource as listed and read. The CSP lets the card frame tack content and load Geist. */
export function cardResource(contentOrigin: string) {
  return {
    uri: CARD_URI,
    name: "Tack card",
    description: "A tack's live preview, title, board and question, with a button to open it in Tack.",
    mimeType: CARD_MIME,
    _meta: {
      ui: {
        csp: { frameDomains: [contentOrigin], resourceDomains: ["https://fonts.googleapis.com", "https://fonts.gstatic.com"] },
        prefersBorder: false,
      },
    },
  };
}

export const CARD_HTML = /* html */ `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Tack</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600&display=swap">
<style>
:root { --surf: #fff; --fg: #0d0d0d; --mut: #5c5c5c; --line: #e6e6e6; --soft: #f3f3f3; --stage: #f6f6f6; --sig: #1a5fd6;
  --font: "Geist", ui-sans-serif, -apple-system, "Segoe UI", Roboto, sans-serif; --mono: ui-monospace, Menlo, monospace; --cs: light; }
:root[data-theme=dark] { --surf: #161616; --fg: #ededed; --mut: #a3a3a3; --line: #262626; --soft: #1f1f1f; --stage: #111; --sig: #5aa2ff; --cs: dark; }
* { box-sizing: border-box; }
html { color-scheme: light dark; }
html, body { margin: 0; background: transparent; }
body { font: 14px/1.5 var(--font); -webkit-font-smoothing: antialiased; }
[hidden] { display: none !important; }
.c { color-scheme: var(--cs); background: var(--surf); color: var(--fg); border-radius: 14px; box-shadow: inset 0 0 0 1px var(--line); padding: 12px; display: flex; flex-direction: column; gap: 12px; }
.prev { position: relative; aspect-ratio: 16 / 10; border-radius: 9px; overflow: hidden; background: var(--stage); }
.prev::after { content: ""; position: absolute; inset: 0; border-radius: inherit; box-shadow: inset 0 0 0 1px var(--line); pointer-events: none; }
.prev iframe { position: absolute; top: 0; left: 0; width: 960px; height: 600px; border: 0; transform-origin: 0 0; pointer-events: none; background: #fff; }
.nat { background: var(--stage); border-radius: 9px; padding: 12px; display: flex; flex-direction: column; gap: 6px; font-size: 13.5px; }
.nat p { margin: 0; overflow-wrap: anywhere; }
.clamp { display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; white-space: pre-wrap; }
.strong { font-weight: 500; }
.bar { height: 4px; border-radius: 99px; background: var(--line); overflow: hidden; }
.bar span { display: block; height: 100%; background: var(--fg); }
.txt { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
h1 { margin: 0; font-size: 15px; font-weight: 500; line-height: 1.3; overflow-wrap: anywhere; }
.mut { color: var(--mut); }
.mono { font-family: var(--mono); font-size: 12px; }
.sm { margin: 0; font-size: 13px; overflow-wrap: anywhere; }
.ask { display: flex; align-items: baseline; gap: 8px; margin-top: 6px; }
.ask p { margin: 0; font-size: 13.5px; overflow-wrap: anywhere; }
.chip { flex: none; font-size: 12px; font-weight: 500; padding: 2px 8px; border-radius: 99px; background: var(--fg); color: var(--surf); white-space: nowrap; }
.st { display: flex; align-items: center; gap: 8px; font-size: 12.5px; color: var(--mut); }
.dots { display: inline-flex; gap: 3px; } .dots i { width: 4px; height: 4px; border-radius: 50%; background: var(--sig); animation: b 1.2s infinite ease-in-out; }
.dots i:nth-child(2) { animation-delay: .15s; } .dots i:nth-child(3) { animation-delay: .3s; }
@keyframes b { 0%, 80%, 100% { opacity: .25 } 40% { opacity: 1 } }
@media (prefers-reduced-motion: reduce) { .dots i { animation: none; opacity: .8; } }
.btn { align-self: flex-start; display: inline-flex; align-items: center; gap: 6px; height: 34px; padding: 0 12px; border-radius: 9px; background: var(--fg); color: var(--surf); font: 500 13px/1 var(--font); text-decoration: none; transition: transform .14s cubic-bezier(.23, 1, .32, 1); }
.btn:active { transform: scale(.97); }
.btn svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
:focus-visible { outline: 2px solid var(--sig); outline-offset: 2px; }
@media (pointer: coarse) { .btn { height: 44px; } }
</style></head>
<body>
<article class="c" aria-labelledby="t">
  <div class="prev" id="prev" hidden><iframe id="f" tabindex="-1" aria-hidden="true" sandbox="allow-scripts" title=""></iframe></div>
  <div class="nat" id="nat" hidden></div>
  <div class="txt" aria-live="polite">
    <h1 id="t"></h1>
    <p class="sm mut" id="b" hidden></p>
    <p class="sm mut" id="sum" hidden></p>
    <div class="ask" id="ask" hidden><span class="chip" id="al"></span><p id="aq"></p></div>
  </div>
  <div class="st" id="st" role="status"><span class="dots" id="dots" aria-hidden="true"><i></i><i></i><i></i></span><span id="stt">Working</span></div>
  <a class="btn" id="open" href="#" target="_blank" rel="noopener noreferrer" hidden>Open in Tack<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3h7v7M13 3 4 12"/></svg></a>
</article>
<script>
(() => {
  const $ = (id) => document.getElementById(id), root = document.documentElement;
  const show = (id, on) => { $(id).hidden = !on; };
  const text = (id, s) => { $(id).textContent = s || ""; show(id, !!s); };
  const post = (m) => parent.postMessage({ jsonrpc: "2.0", ...m }, "*");
  const waiting = new Map();
  let seq = 0, host = {}, hostTheme = null;
  const request = (method, params) => new Promise((ok, fail) => { const id = ++seq; waiting.set(id, { ok, fail }); post({ id, method, params }); });

  const dark = matchMedia("(prefers-color-scheme: dark)");
  const theme = () => { root.dataset.theme = hostTheme || (dark.matches ? "dark" : "light"); };
  dark.addEventListener("change", theme);
  theme();

  function context(c) {
    if (!c) return;
    if (c.theme) { hostTheme = c.theme; theme(); }
    const d = c.containerDimensions;
    if (d) { root.style.height = "height" in d ? "100vh" : ""; root.style.maxHeight = d.maxHeight ? d.maxHeight + "px" : ""; root.style.maxWidth = d.maxWidth ? d.maxWidth + "px" : ""; }
  }

  const safe = (u) => (/^https?:\\/\\//i.test(u || "") ? u : "");
  const hostOf = (u) => { try { return new URL(u).host.replace(/^www\\./, ""); } catch { return ""; } };
  const plural = (n, one, many) => n + " " + (n === 1 ? one : many);

  function native(t) {
    const d = t.data || {}, s = t.state || {}, box = $("nat");
    box.replaceChildren();
    const line = (s, cls) => { if (!s) return; const p = document.createElement("p"); p.textContent = s; if (cls) p.className = cls; box.append(p); };
    if (t.kind === "note") line(d.text, "clamp");
    if (t.kind === "checklist") {
      const items = s.items || [], done = items.filter((i) => i.done).length;
      line(done + " of " + items.length + " done");
      const bar = document.createElement("div"), fill = document.createElement("span");
      bar.className = "bar"; fill.style.width = (items.length ? Math.round((done / items.length) * 100) : 0) + "%";
      bar.append(fill); box.append(bar);
    }
    if (t.kind === "poll") { line(d.question, "strong"); line(plural((d.options || []).length, "option", "options") + " · " + plural(Object.keys(s.votes || {}).length, "vote", "votes"), "mut"); }
    if (t.kind === "link") { line(d.title || d.author, "strong"); line(d.site || hostOf(d.url), "mut mono"); }
    show("nat", box.childNodes.length > 0);
  }

  function render(t, previewUrl) {
    text("t", t.title || "Untitled");
    text("b", t.board_title);
    const card = t.card || {};
    text("sum", card.ask ? "" : card.summary);
    show("ask", !!card.ask);
    $("al").textContent = card.ask_label || "Respond";
    $("aq").textContent = card.ask || "";
    const preview = safe(previewUrl);
    if (preview && $("f").getAttribute("src") !== preview) $("f").src = preview;
    show("prev", !!preview);
    if (preview) show("nat", false); else native(t);
    show("st", !!(t.status && t.status.text));
    if (t.status && t.status.text) $("stt").textContent = (t.status.by || "Your agent") + " is " + t.status.text.charAt(0).toLowerCase() + t.status.text.slice(1);
    const url = safe(t.url);
    $("open").href = url || "#";
    show("open", !!url);
  }

  function failed(message) {
    text("t", "Not saved");
    text("b", message);
    ["prev", "nat", "sum", "ask", "st", "open"].forEach((id) => show(id, false));
  }

  function result(r) {
    const t = r && r.structuredContent;
    if (r && r.isError) return failed((r.content || []).map((c) => c.text).filter(Boolean).join(" "));
    if (t && typeof t === "object") render(t, r._meta && r._meta["tack/preview_url"]);
  }

  addEventListener("message", (e) => {
    if (e.source !== parent) return;
    const m = e.data;
    if (!m || m.jsonrpc !== "2.0") return;
    if (!m.method) {
      const w = waiting.get(m.id);
      if (w) { waiting.delete(m.id); m.error ? w.fail(m.error) : w.ok(m.result || {}); }
      return;
    }
    const p = m.params || {};
    if (m.method === "ui/notifications/tool-input") { if (p.arguments && p.arguments.title && !$("t").textContent) text("t", p.arguments.title); }
    else if (m.method === "ui/notifications/tool-result") result(p);
    else if (m.method === "ui/notifications/tool-cancelled") { $("stt").textContent = "Cancelled"; show("dots", false); }
    else if (m.method === "ui/notifications/host-context-changed") context(p);
    else if (m.id !== undefined) post(m.method === "ui/resource-teardown" || m.method === "ping" ? { id: m.id, result: {} } : { id: m.id, error: { code: -32601, message: "Method not found" } });
  });

  $("open").addEventListener("click", (e) => {
    if (!host.openLinks) return;
    e.preventDefault();
    const url = $("open").href;
    request("ui/open-link", { url }).catch(() => { host.openLinks = null; open(url, "_blank", "noopener"); });
  });

  new ResizeObserver(([e]) => { $("f").style.transform = "scale(" + e.contentRect.width / 960 + ")"; }).observe($("prev"));

  function reportSize() {
    let w = 0, h = 0, queued = false;
    const send = () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        const was = root.style.height;
        root.style.height = "max-content";
        const height = Math.ceil(root.getBoundingClientRect().height);
        root.style.height = was;
        const width = Math.ceil(innerWidth);
        if (width !== w || height !== h) { w = width; h = height; post({ method: "ui/notifications/size-changed", params: { width, height } }); }
      });
    };
    const ro = new ResizeObserver(send);
    ro.observe(root);
    ro.observe(document.body);
    send();
  }

  request("ui/initialize", { appInfo: { name: "Tack", version: "${VERSION}" }, appCapabilities: { availableDisplayModes: ["inline"] }, protocolVersion: "2026-01-26" })
    .then((r) => { host = r.hostCapabilities || {}; context(r.hostContext); post({ method: "ui/notifications/initialized", params: {} }); reportSize(); })
    .catch(() => {});
})();
</script>
</body></html>`;
