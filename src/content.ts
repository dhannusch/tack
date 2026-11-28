import { marked } from "marked";
import { type Env, boardStub, subkey, hmacHex, safeEqual, esc, typeFor } from "./util";
import { RUNTIME_JS } from "./runtime";
import { KIT_CSS } from "./kit";

// Serves tack content, and only tack content, from the content hostname. Every response but the
// runtime script and the kit stylesheet carries a sandbox CSP, whatever its type, so even opened
// directly it has no origin and no access to anything of the owner's. URLs are signed per version and expire.

const SANDBOX = "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads allow-presentation";
const HOUR = 3600;

export function contentOrigin(env: Env, appOrigin: string) {
  return (env.CONTENT_ORIGIN || appOrigin).replace(/\/$/, "");
}

/** A signed link to a tack version's content, valid for at least 12 hours. Stable within the hour so browsers can cache. */
export async function contentUrl(env: Env, appOrigin: string, boardId: string, tackId: string, version: number) {
  const exp = (Math.ceil(Date.now() / 1000 / HOUR) + 12) * HOUR;
  const sig = (await hmacHex(await subkey(env, "content"), `${boardId}/${tackId}/${version}/${exp}`)).slice(0, 32);
  return `${contentOrigin(env, appOrigin)}/_c/${boardId}/${tackId}/${version}/${exp}.${sig}/`;
}

export async function serveContent(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === "/_rt.js") return asset(RUNTIME_JS, "text/javascript; charset=utf-8");
  if (url.pathname === "/kit.css") return asset(KIT_CSS, "text/css; charset=utf-8");
  const res = await serveTack(request, env, url).catch(() => plain("Bad request", 400));
  res.headers.set("content-security-policy", SANDBOX);
  return res;
}

async function serveTack(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { headers: cors() });

  const m = url.pathname.match(/^\/_c\/([a-z0-9]+)\/([a-z0-9]+)\/(\d+)\/(\d+)\.([a-f0-9]{32})\/(.*)$/);
  if (!m) return plain("Not found", 404);
  const [, boardId, tackId, versionStr, expStr, sig, rawPath] = m;
  const exp = Number(expStr);
  if (exp * 1000 < Date.now()) return plain("This link has expired. Reload the page you opened it from.", 410);
  const expected = (await hmacHex(await subkey(env, "content"), `${boardId}/${tackId}/${versionStr}/${exp}`)).slice(0, 32);
  if (!safeEqual(sig, expected)) return plain("Not found", 404);

  const version = Number(versionStr);
  let path = decodeURIComponent(rawPath);
  const board = boardStub(env, boardId);

  // The tack's root: its entry file, rendered for doc, deck and file kinds.
  if (path === "" || path === "index") {
    const info = await board.tackInfo(tackId, { version }).catch(() => null) as { kind: string; title: string; entry: string; files?: { path: string; type: string; size: number }[] } | null;
    if (!info) return plain("Not found", 404);
    if (info.kind === "file") {
      const f = info.files?.[0];
      if (!f) return plain("Not found", 404);
      return html(fileViewer(info.title, f));
    }
    path = info.entry;
  }

  const file = await board.getFile(tackId, version, path).catch(() => null);
  if (!file) return plain("Not found", 404);

  if (path === file.entry && (file.kind === "doc" || file.kind === "deck")) {
    const md = new TextDecoder().decode(file.body);
    return html(file.kind === "deck" ? deckPage(file.title, md) : docPage(file.title, md));
  }
  const type = file.type || typeFor(path);
  if (type.startsWith("text/html")) {
    return html(injectRuntime(new TextDecoder().decode(file.body)));
  }
  return new Response(file.body, { headers: { "content-type": type, ...cors(), "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff" } });
}

function injectRuntime(doc: string): string {
  const tag = `<script src="/_rt.js"></script>`;
  if (/<head[^>]*>/i.test(doc)) return doc.replace(/<head[^>]*>/i, (h) => `${h}${tag}`);
  if (/<html[^>]*>/i.test(doc)) return doc.replace(/<html[^>]*>/i, (h) => `${h}<head>${tag}</head>`);
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${tag}</head><body>${doc}</body></html>`;
}

function shell(title: string, body: string, extraHead = ""): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title><script src="/_rt.js"></script><link rel="stylesheet" href="/kit.css">${extraHead}</head><body>${body}</body></html>`;
}

function docPage(title: string, md: string): string {
  const body = marked.parse(md, { async: false, gfm: true }) as string;
  return shell(title, `<main class="tk-doc">${body}</main>`);
}

function deckPage(title: string, md: string): string {
  const slides = md.split(/\n-{3,}[ \t]*\n/).map((s) => s.trim()).filter(Boolean);
  const sections = slides.map((s, i) => `<section class="tk-slide${i === 0 ? " on" : ""}">${marked.parse(s, { async: false, gfm: true })}</section>`).join("");
  return shell(title, `<div class="tk-deck" tabindex="0">${sections}<div class="tk-deck-bar"><span class="tk-deck-fill"></span></div><div class="tk-deck-count"></div></div>
<script>
(() => {
  const s = [...document.querySelectorAll(".tk-slide")], fill = document.querySelector(".tk-deck-fill"), count = document.querySelector(".tk-deck-count");
  let i = Math.min(Math.max((parseInt(location.hash.slice(1)) || 1) - 1, 0), s.length - 1);
  const go = (n) => { i = Math.max(0, Math.min(s.length - 1, n)); s.forEach((el, k) => el.classList.toggle("on", k === i));
    fill.style.width = ((i + 1) / s.length * 100) + "%"; count.textContent = (i + 1) + " / " + s.length; history.replaceState(null, "", "#" + (i + 1)); };
  addEventListener("keydown", (e) => {
    if (["ArrowRight", "PageDown", " "].includes(e.key)) { e.preventDefault(); go(i + 1); }
    if (["ArrowLeft", "PageUp"].includes(e.key)) { e.preventDefault(); go(i - 1); }
    if (e.key === "Home") go(0); if (e.key === "End") go(s.length - 1);
  });
  document.querySelector(".tk-deck").addEventListener("click", (e) => {
    if (e.target.closest("a,button,input,textarea,select,label,video,audio,[data-tack-send]")) return;
    go(e.clientX < innerWidth * 0.3 ? i - 1 : i + 1);
  });
  let x0 = null;
  addEventListener("touchstart", (e) => (x0 = e.touches[0].clientX), { passive: true });
  addEventListener("touchend", (e) => { if (x0 === null) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 50) go(i + (dx < 0 ? 1 : -1)); x0 = null; });
  go(i);
})();
</script>`);
}

function fileViewer(title: string, f: { path: string; type: string; size: number }): string {
  const src = esc(encodeURI(f.path));
  let inner: string;
  if (f.type.startsWith("image/")) inner = `<img src="${src}" alt="${esc(title)}" class="tk-media">`;
  else if (f.type.startsWith("video/")) inner = `<video src="${src}" controls playsinline class="tk-media"></video>`;
  else if (f.type.startsWith("audio/")) inner = `<div class="tk-file"><h1>${esc(title)}</h1><audio src="${src}" controls></audio></div>`;
  else if (f.type === "application/pdf") return shell(title, `<iframe src="${src}" title="${esc(title)}" style="position:fixed;inset:0;width:100%;height:100%;border:0"></iframe>`);
  else inner = `<div class="tk-file"><h1>${esc(f.path)}</h1><p class="tk-muted">${(f.size / 1024).toFixed(1)} KB · ${esc(f.type)}</p><a class="tk-btn" href="${src}" download>Download</a></div>`;
  return shell(title, `<div class="tk-center">${inner}</div>`);
}

function html(body: string): Response {
  return new Response(body, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "private, max-age=3600",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      ...cors(),
    },
  });
}

function asset(body: string, type: string): Response {
  return new Response(body, { headers: { "content-type": type, "cache-control": "public, max-age=300", ...cors() } });
}

function plain(text: string, status: number): Response {
  return new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8", ...cors() } });
}

/** Sandboxed pages have a "null" origin; they may fetch their own files. */
function cors(): Record<string, string> {
  return { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, HEAD, OPTIONS" };
}
