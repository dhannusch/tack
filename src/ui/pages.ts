import { esc } from "../util";
import { APP_CSS } from "./styles";
import CLIENT_JS from "./app.client.js";

// Server-rendered shells. Each page carries its config, the shared stylesheet and the client
// script under a per-response nonce; the client renders from Tack's JSON API and keeps it live.

const FONTS = `<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600&family=Geist+Mono:wght@400;500&display=swap">`;

const FAVICON = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><style>.i{fill:#0d0d0d}@media (prefers-color-scheme:dark){.i{fill:#ededed}}</style><path class="i" fill-rule="evenodd" opacity=".3" d="M3 9a6 6 0 1 0 12 0a6 6 0 1 0 -12 0ZM1 7a6 6 0 1 0 12 0a6 6 0 1 0 -12 0Z"/><circle class="i" cx="7" cy="7" r="6"/></svg>')}`;

// Runs before first paint so a chosen theme never flashes the other one. Settings calls __tackTheme too.
const THEME_JS = `(function(){var d=document.documentElement;window.__tackTheme=function(t){if(t==="light"||t==="dark")d.dataset.theme=t;else delete d.dataset.theme;
document.querySelectorAll('meta[name="theme-color"]').forEach(function(m){m.content=t==="dark"||(t!=="light"&&m.media.indexOf("dark")>0)?"#0d0d0d":"#ffffff"})};
var t=null;try{t=localStorage.getItem("tack:theme")}catch(e){}window.__tackTheme(t)})();`;

interface PageConfig {
  page: "home" | "board" | "tack" | "settings";
  boardId?: string;
  tackId?: string;
  share?: string;
  viewer?: string;
  interactive?: boolean;
  owner?: boolean;
  singleTack?: boolean;
}

function page(title: string, config: PageConfig | null, body = "", status = 200, formAction = "'self'"): Response {
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="referrer" content="same-origin">
<title>${esc(title)}</title><link rel="icon" href="${FAVICON}">${FONTS}
<link rel="manifest" href="/manifest.webmanifest"><link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta name="apple-mobile-web-app-title" content="Tack"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-capable" content="yes">
<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#0d0d0d" media="(prefers-color-scheme: dark)">
<script nonce="${nonce}">${THEME_JS}</script>
<style>${APP_CSS}</style></head><body>${body || `<div id="app"></div>`}<div class="toast" id="toast" role="status"></div>
${config ? `<script nonce="${nonce}">window.__TACK__=${JSON.stringify(config).replace(/</g, "\\u003c")};</script><script nonce="${nonce}">${CLIENT_JS}</script>` : ""}
</body></html>`;
  return new Response(html, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": [
        "default-src 'self'",
        `script-src 'nonce-${nonce}'`,
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src https://fonts.gstatic.com",
        "img-src 'self' data: https:",
        "connect-src 'self'",
        "frame-src 'self' https: http://localhost:* http://127.0.0.1:*",
        "frame-ancestors 'none'",
        "base-uri 'none'",
        `form-action ${formAction}`,
      ].join("; "),
      "x-content-type-options": "nosniff",
      "referrer-policy": "same-origin",
      "permissions-policy": "camera=(), microphone=(), geolocation=()",
    },
  });
}

export const homePage = () => page("Tack", { page: "home", owner: true });
export const settingsPage = () => page("Settings · Tack", { page: "settings", owner: true });

export function boardPage(o: { boardId: string; share?: string; viewer: string; interactive: boolean; owner: boolean }) {
  return page("Tack", { page: "board", ...o });
}

export function tackPage(o: { boardId: string; tackId: string; share?: string; viewer: string; interactive: boolean; owner: boolean; singleTack: boolean }) {
  return page("Tack", { page: "tack", ...o });
}

const PIN = `<svg viewBox="0 0 64 64" width="28" height="28" aria-hidden="true"><defs><mask id="tk-gloss" maskUnits="userSpaceOnUse" x="0" y="0" width="64" height="64"><rect width="64" height="64" fill="#fff"/><path d="M17.25 24.72A12.5 12.5 0 0 1 26.83 16.69" fill="none" stroke="#000" stroke-width="4.5" stroke-linecap="round"/></mask></defs><path fill="currentColor" fill-rule="evenodd" opacity=".22" d="M16 35a19 19 0 1 0 38 0a19 19 0 1 0 -38 0ZM10 29a19 19 0 1 0 38 0a19 19 0 1 0 -38 0Z"/><circle cx="29" cy="29" r="19" fill="currentColor" mask="url(#tk-gloss)"/></svg>`;

export function messagePage(title: string, body: string, status = 404): Response {
  return page(title, null, `<div class="signin"><div>${PIN}<h1>${esc(title)}</h1><p>${esc(body)}</p></div></div>`, status);
}

export function signedOutPage(): Response {
  return page("Sign in · Tack", null, `<div class="signin"><div>${PIN}<h1>Sign in to Tack</h1>
<p>Ask your agent for a sign-in link. It works once and lasts 30 minutes.</p>
<p class="mono" style="font-size:12.5px;margin-top:8px">"Send me a Tack sign-in link"</p>
<form method="post" action="/auth/paste" class="paste"><label for="link">Using Tack from your home screen? Paste the link here.</label>
<div><input id="link" name="link" type="url" placeholder="https://…/auth/…" autocomplete="off" required><button class="btn primary" type="submit">Sign in</button></div></form></div></div>`, 401);
}

/** A sign-in link's page. Signing in takes a press, so link previews in chat apps can't use the link up. */
export function signInPage(): Response {
  return page("Sign in · Tack", null, `<div class="signin"><div>${PIN}<h1>Sign in to Tack</h1>
<p>This link works once. Press Sign in to use it on this browser.</p>
<form method="post" style="margin-top:8px"><button class="btn primary" type="submit">Sign in</button></form></div></div>`);
}

/** The owner approves an OAuth client. The form posts back to Tack, which redirects to the client, so form-action allows it. */
export function approvePage(o: { name: string; returnHost: string; fields: Record<string, string> }): Response {
  const hidden = Object.entries(o.fields).map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join("");
  return page(`Connect ${o.name} · Tack`, null, `<div class="signin"><div>${PIN}<h1>${esc(o.name)} wants to use your Tack</h1>
<p>It gets full access to your Tack. It will be able to:</p>
<ul style="margin:0;padding-left:18px;text-align:left;color:var(--mut)"><li>Read and change every board and tack</li><li>Delete boards and tacks</li><li>Read your responses</li><li>Make share links</li></ul>
<p>Then you go back to ${esc(o.returnHost)}. You can remove it in Settings at any time.</p>
<form method="post" action="/oauth/authorize" style="display:flex;gap:8px;margin-top:8px">${hidden}
<button class="btn" type="submit" name="decision" value="deny">Deny</button><button class="btn primary" type="submit" name="decision" value="approve">Approve</button></form></div></div>`, 200, "'self' https: http:");
}
