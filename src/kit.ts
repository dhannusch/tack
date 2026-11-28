// The optional starter kit (/kit.css). Docs and decks use it; pages may link it or ignore it.
// It sets sensible defaults and exposes CSS variables. It is not a component library.

export const KIT_CSS = /* css */ `
@import url("https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600&family=Geist+Mono:wght@400;500&display=swap");
:root {
  --tk-bg: #ffffff; --tk-fg: #111111; --tk-muted: #5c5c5c; --tk-line: #e6e6e6; --tk-soft: #f4f4f4;
  --tk-accent: #1a5fd6; --tk-accent-fg: #ffffff; --tk-good: #1e8a5a; --tk-warn: #a8650b; --tk-bad: #c0392b;
  --tk-font: "Geist", ui-sans-serif, -apple-system, "Segoe UI", Roboto, sans-serif;
  --tk-mono: "Geist Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  --tk-radius: 12px;
  color-scheme: light dark;
}
@media (prefers-color-scheme: dark) {
  :root {
    --tk-bg: #0d0d0d; --tk-fg: #ededed; --tk-muted: #a3a3a3; --tk-line: #262626; --tk-soft: #1a1a1a;
    --tk-accent: #5aa2ff; --tk-accent-fg: #0d0d0d; --tk-good: #3fb27f; --tk-warn: #e0a64a; --tk-bad: #ef6a5f;
  }
}
*, *::before, *::after { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body { margin: 0; background: var(--tk-bg); color: var(--tk-fg); font: 16px/1.6 var(--tk-font); -webkit-font-smoothing: antialiased; }
::selection { background: color-mix(in srgb, var(--tk-accent) 25%, transparent); }
h1, h2, h3, h4 { line-height: 1.2; letter-spacing: -0.02em; font-weight: 600; margin: 1.6em 0 0.5em; text-wrap: balance; }
h1 { font-size: clamp(1.8rem, 5vw, 2.4rem); letter-spacing: -0.03em; margin-top: 0; }
h2 { font-size: 1.4rem; } h3 { font-size: 1.12rem; }
p, ul, ol, table, pre, blockquote, figure { margin: 0 0 1.1em; }
a { color: var(--tk-accent); text-underline-offset: 3px; }
img, video, canvas, svg { max-width: 100%; height: auto; }
hr { border: 0; height: 1px; background: var(--tk-line); margin: 2.4em 0; }
code { font: 0.88em var(--tk-mono); background: var(--tk-soft); padding: 0.12em 0.36em; border-radius: 6px; }
pre { background: var(--tk-soft); padding: 14px 16px; border-radius: var(--tk-radius); overflow-x: auto; font-size: 0.88em; }
pre code { background: none; padding: 0; }
blockquote { margin-left: 0; padding: 12px 16px; background: var(--tk-soft); border-radius: var(--tk-radius); color: var(--tk-muted); }
ul, ol { padding-left: 1.3em; } li { margin: 0.25em 0; }
table { width: 100%; border-collapse: collapse; font-size: 0.94em; font-variant-numeric: tabular-nums; display: block; overflow-x: auto; }
@media (min-width: 640px) { table { display: table; } }
th { text-align: left; font-weight: 500; color: var(--tk-muted); font-size: 0.85em; }
th, td { padding: 9px 12px; border-bottom: 1px solid var(--tk-line); vertical-align: top; }
button, .tk-btn { font: 500 0.95rem/1 var(--tk-font); min-height: 44px; padding: 0 16px; border: 0; border-radius: 10px; background: var(--tk-fg); color: var(--tk-bg); cursor: pointer; display: inline-flex; align-items: center; gap: 8px; text-decoration: none; transition: transform 0.14s cubic-bezier(0.23, 1, 0.32, 1); }
button:active, .tk-btn:active { transform: scale(0.97); }
input, textarea, select { font: inherit; color: inherit; background: var(--tk-bg); border: 1px solid var(--tk-line); border-radius: 10px; padding: 10px 12px; min-height: 44px; width: 100%; }
input[type="checkbox"], input[type="radio"] { width: auto; min-height: 0; accent-color: var(--tk-fg); }
label { display: block; font-weight: 500; font-size: 0.92rem; margin: 0 0 6px; }
:focus-visible { outline: 2px solid var(--tk-accent); outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { transition: none !important; animation: none !important; } }

/* docs */
.tk-doc { max-width: 720px; margin: 0 auto; padding: 48px 20px 96px; }
.tk-muted { color: var(--tk-muted); }

/* decks */
.tk-deck { position: fixed; inset: 0; overflow: hidden; outline: none; }
.tk-slide { position: absolute; inset: 0; padding: clamp(28px, 7vw, 96px); display: flex; flex-direction: column; justify-content: center; opacity: 0; pointer-events: none; transition: opacity 0.22s ease; font-size: clamp(17px, 2.3vw, 28px); overflow-y: auto; }
.tk-slide.on { opacity: 1; pointer-events: auto; }
.tk-slide > * { max-width: 1100px; }
.tk-slide h1 { font-size: 2.5em; } .tk-slide h2 { font-size: 1.8em; margin-top: 0; }
.tk-deck-bar { position: fixed; left: 0; right: 0; bottom: 0; height: 3px; background: var(--tk-soft); }
.tk-deck-fill { display: block; height: 100%; width: 0; background: var(--tk-fg); transition: width 0.22s ease; }
.tk-deck-count { position: fixed; right: 16px; bottom: 12px; font: 500 12px var(--tk-mono); color: var(--tk-muted); }
@media print { .tk-deck { position: static; } .tk-slide { position: relative; opacity: 1; min-height: 100vh; page-break-after: always; } .tk-deck-bar, .tk-deck-count { display: none; } }

/* files */
.tk-center { min-height: 100vh; display: grid; place-items: center; padding: 16px; }
.tk-media { max-height: 92vh; max-width: 100%; border-radius: 12px; }
.tk-file { text-align: center; max-width: 460px; }
.tk-file h1 { font-size: 1.3rem; word-break: break-word; }
`;
