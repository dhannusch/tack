// Tack's own interface: crisp monochrome. Black, white and greys; one blue that only ever means
// "an agent is doing something right now". Geist for interface text, Geist Mono for addresses.

// Dark tokens apply when the person picks Dark, or picks nothing and the system is dark.
const DARK = `--bg: #0d0d0d; --side: #111111; --surf: #161616; --stage: #111111; --fg: #ededed; --mut: #a3a3a3; --line: #262626;
  --board-sage: #29332c; --board-blue: #28313b; --board-sand: #363329; --board-clay: #392e2a;
  --board-taupe: #342f2b; --board-lavender: #312e39; --board-teal: #253534; --board-fg: var(--fg);
  --soft: #1f1f1f; --sig: #5aa2ff; --sigsoft: #15253d; --ok: #3fb27f; --bad: #ef6a5f; --dim: rgb(0 0 0 / .6); color-scheme: dark;`;

export const APP_CSS = /* css */ `
:root {
  --bg: #ffffff; --side: #f9f9f9; --surf: #ffffff; --stage: #f6f6f6; --fg: #0d0d0d; --mut: #5c5c5c; --line: #e6e6e6;
  --board-sage: #d6e1d5; --board-blue: #d3dfe9; --board-sand: #e6dfd2; --board-clay: #ead7ce;
  --board-taupe: #dfd6cd; --board-lavender: #ded9e7; --board-teal: #cfe1df; --board-fg: #343635;
  --soft: #f3f3f3; --sig: #1a5fd6; --sigsoft: #e7effd; --ok: #1e8a5a; --bad: #c0392b; --dim: rgb(0 0 0 / .32);
  --font: "Geist", ui-sans-serif, -apple-system, "Segoe UI", Roboto, sans-serif; --mono: "Geist Mono", ui-monospace, Menlo, monospace;
  --ease: cubic-bezier(.23, 1, .32, 1);
  color-scheme: light;
}
:root[data-theme="dark"] { ${DARK} }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { ${DARK} } }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
html, body { margin: 0; background: var(--bg); color: var(--fg); font: 14px/1.5 var(--font); -webkit-font-smoothing: antialiased; }
::selection { background: var(--sigsoft); }
a { color: inherit; text-decoration: none; }
button { font: inherit; color: inherit; }
:focus-visible { outline: 2px solid var(--sig); outline-offset: 2px; }
.mono { font-family: var(--mono); }
.mut { color: var(--mut); }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
.ico { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; flex: none; }

.btn { font-size: 13px; font-weight: 500; display: inline-flex; align-items: center; justify-content: center; gap: 6px; border: 0; border-radius: 9px; padding: 0 12px; height: 34px; background: var(--soft); color: var(--fg); cursor: pointer; white-space: nowrap; transition: transform .14s var(--ease), opacity .15s; }
.btn:active { transform: scale(.97); }
.btn.primary { background: var(--fg); color: var(--bg); }
.btn.ghost { background: transparent; }
.btn.icon { width: 34px; padding: 0; }
.btn:disabled { opacity: .4; cursor: default; }
@media (pointer: coarse) { .btn { height: 44px; } .btn.icon { width: 44px; } }

/* One digit makes a circle, more make an even pill: the width never drops below the height. */
.chip { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 22px; min-width: 22px; padding: 0 7px; font-size: 12px; font-weight: 500; line-height: 1; font-variant-numeric: tabular-nums; border-radius: 99px; background: var(--soft); color: var(--fg); white-space: nowrap; }
.chip.inv { background: var(--fg); color: var(--bg); }
.chip.sig { background: var(--sigsoft); color: var(--sig); }
.av { width: 28px; height: 28px; border-radius: 50%; display: grid; place-items: center; font-size: 12px; font-weight: 600; background: var(--soft); color: var(--fg); position: relative; box-shadow: 0 0 0 2px var(--bg); flex: none; }
.av + .av { margin-left: -6px; }
.av .pulse { position: absolute; right: -2px; bottom: -2px; width: 10px; height: 10px; border-radius: 50%; background: var(--sig); box-shadow: 0 0 0 2px var(--bg); }
.dots { display: inline-flex; gap: 3px; } .dots i { width: 4px; height: 4px; border-radius: 50%; background: var(--sig); animation: tkb 1.2s infinite ease-in-out; }
.dots i:nth-child(2) { animation-delay: .15s; } .dots i:nth-child(3) { animation-delay: .3s; }
@keyframes tkb { 0%, 80%, 100% { opacity: .25 } 40% { opacity: 1 } }
@media (prefers-reduced-motion: reduce) { .dots i { animation: none; opacity: .8; } * { transition: none !important; } }

/* app frame */
.app { display: flex; min-height: 100dvh; }
.side { width: 248px; flex: none; background: var(--side); box-shadow: inset -1px 0 0 var(--line); padding: 16px 12px; display: flex; flex-direction: column; gap: 18px; position: sticky; top: 0; height: 100dvh; overflow-y: auto; }
.brand { display: flex; align-items: center; gap: 8px; padding: 2px 8px; font-weight: 600; font-size: 17px; letter-spacing: -.045em; }
.nav { display: flex; align-items: center; gap: 10px; padding: 7px 10px; border-radius: 8px; font-size: 13.5px; min-height: 34px; }
.nav:hover { background: var(--soft); }
.nav.on { background: var(--soft); font-weight: 500; }
.nav .grow { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.navlabel { font-size: 12px; color: var(--mut); padding: 0 10px 6px; }
.main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.top { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 10px 20px; min-height: 56px; box-shadow: inset 0 -1px 0 var(--line); position: sticky; top: 0; background: var(--bg); z-index: 5; }
.crumb { flex: 1; min-width: 0; font-size: 13px; color: var(--mut); display: flex; align-items: center; gap: 6px; white-space: nowrap; overflow: hidden; }
.crumb b { color: var(--fg); font-weight: 500; overflow: hidden; text-overflow: ellipsis; }
.who { display: flex; align-items: center; }
@media (max-width: 860px) { .side { display: none; } .top { padding: 8px 12px; } }

/* board */
.boardwrap { display: flex; flex: 1; min-height: 0; }
.boardbody { flex: 1; min-width: 0; padding: 28px 28px 64px; display: flex; flex-direction: column; gap: 30px; }
.bhead h1 { margin: 0; font-size: 30px; line-height: 1.15; font-weight: 600; letter-spacing: -.025em; text-wrap: balance; }
.bhead p { margin: 6px 0 0; color: var(--mut); font-size: 15px; max-width: 62ch; }
.sechead { display: flex; align-items: center; gap: 2px; min-height: 28px; margin: 0 0 8px; }
.sec h2 { display: flex; align-items: baseline; gap: 8px; margin: 0; font-size: 13px; font-weight: 600; min-width: 0; }
.sec h2 span { font-weight: 400; color: var(--mut); }
.btn.secmore { width: 28px; height: 28px; border-radius: 8px; color: var(--mut); }
.btn.secmore:hover, .btn.secmore[aria-expanded="true"] { color: var(--fg); background: var(--soft); }
@media (pointer: coarse) { .btn.secmore { width: 44px; height: 44px; margin: -8px -6px; } }
.dropzone { min-height: 76px; display: grid; place-items: center; border: 1px dashed var(--line); border-radius: 14px; color: var(--mut); font-size: 13px; transition: border-color .15s, color .15s; }
.dropzone.over { border-color: var(--fg); color: var(--fg); }
.sec.dragonly { display: none; }
.is-dragging .sec.dragonly { display: block; }
.btn.addsec { color: var(--mut); margin-left: -12px; }
.btn.addsec:hover { color: var(--fg); background: var(--soft); }
.card.dragging { opacity: .4; }
.is-dragging, .is-dragging * { cursor: grabbing !important; user-select: none; }
.is-dragging .card:hover { transform: none; box-shadow: inset 0 0 0 1px var(--line); }
.is-dragging .cardmore { opacity: 0; }
.dragghost { position: fixed; left: 0; top: 0; z-index: 50; pointer-events: none; max-width: 240px; padding: 7px 12px; border-radius: 10px; background: var(--fg); color: var(--bg); font-size: 13px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; box-shadow: 0 12px 32px -12px rgb(0 0 0 / .45); }
.dropline { position: fixed; z-index: 4; pointer-events: none; width: 3px; border-radius: 2px; background: var(--fg); }
.dropline.across { height: 3px; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr)); gap: 14px; }
.card { background: var(--surf); border-radius: 14px; box-shadow: inset 0 0 0 1px var(--line); padding: 14px; display: flex; flex-direction: column; gap: 12px; min-width: 0; transition: box-shadow .16s ease, transform .18s var(--ease); cursor: pointer; position: relative; }
.card:hover { box-shadow: inset 0 0 0 1px var(--fg); transform: translateY(-1px); }
.card.ask .foot { flex-wrap: wrap; }
.card.ask { box-shadow: inset 0 0 0 1.5px var(--fg); }
.card h3 { margin: 0; font-size: 15px; font-weight: 500; line-height: 1.3; }
.card .sum { margin: 2px 0 0; font-size: 13px; color: var(--mut); }
.foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; color: var(--mut); margin-top: auto; }
.kind { display: inline-flex; align-items: center; gap: 6px; }
.status { display: flex; align-items: center; gap: 8px; font-size: 12.5px; color: var(--mut); }
.prev { position: relative; aspect-ratio: 16 / 10; border-radius: 9px; overflow: hidden; background: var(--stage); box-shadow: inset 0 0 0 1px var(--line); }
.prev iframe { position: absolute; top: 0; left: 0; width: 960px; height: 600px; border: 0; transform-origin: 0 0; pointer-events: none; background: #fff; }
.prev.dark iframe { background: transparent; }
.native { border-radius: 9px; background: var(--soft); padding: 12px; font-size: 13.5px; display: flex; flex-direction: column; gap: 8px; }
.row { display: flex; justify-content: space-between; gap: 10px; align-items: center; font-size: 13px; padding: 8px 10px; border-radius: 9px; background: var(--soft); }
.check { display: flex; gap: 9px; align-items: center; font-size: 13.5px; background: none; border: 0; padding: 4px 0; text-align: left; cursor: pointer; width: 100%; min-height: 32px; }
.check .box { width: 18px; height: 18px; border-radius: 5px; box-shadow: inset 0 0 0 1.5px var(--mut); display: grid; place-items: center; flex: none; }
.check.done .box { background: var(--fg); box-shadow: none; }
.check.done .box::after { content: ""; width: 9px; height: 5px; border: solid var(--bg); border-width: 0 0 2px 2px; transform: rotate(-45deg) translate(1px, -1px); }
.check.done .t { text-decoration: line-through; color: var(--mut); }
.bar { height: 4px; border-radius: 99px; background: var(--soft); overflow: hidden; }
.bar span { display: block; height: 100%; background: var(--fg); }
.opt { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 10px; background: var(--soft); border: 0; width: 100%; text-align: left; cursor: pointer; font-size: 13.5px; position: relative; overflow: hidden; min-height: 40px; }
.opt .fillbar { position: absolute; inset: 0 auto 0 0; background: var(--line); z-index: 0; transition: width .3s var(--ease); }
.opt > span { position: relative; z-index: 1; }
.opt.mine { box-shadow: inset 0 0 0 1.5px var(--fg); }
.activity { width: 300px; flex: none; box-shadow: inset 1px 0 0 var(--line); padding: 24px 20px; display: flex; flex-direction: column; gap: 16px; }
.activity h2 { margin: 0; font-size: 13px; font-weight: 600; }
.ev { display: grid; grid-template-columns: 28px 1fr; gap: 10px; font-size: 13px; line-height: 1.45; }
.ev .when { color: var(--mut); font-size: 12px; }
.activity:not(.open) { display: none; }
@media (max-width: 1100px) { .activity.open { display: flex; position: fixed; right: 0; top: 0; bottom: 0; background: var(--bg); z-index: 20; box-shadow: -10px 0 40px rgb(0 0 0 / .15); overflow-y: auto; } }
@media (max-width: 600px) { .boardbody { padding: 18px 14px 48px; gap: 22px; } .bhead h1 { font-size: 26px; } .grid { grid-template-columns: minmax(0, 1fr); } }
/* Board views */
.viewbar, .views, .filters { display: flex; align-items: center; gap: 6px; }
.viewbar, .filters { flex-wrap: wrap; }
.viewbar { font-size: 12px; margin-block: -10px; }
.viewbar .mut { padding-inline: 12px; line-height: 34px; }
@media (pointer: coarse) { .viewbar .mut { line-height: 44px; } }
.views { border-radius: 12px; background: var(--soft); padding: 3px; gap: 0; }
.views .btn { height: 34px; background: transparent; color: var(--mut); padding-inline: 10px; }
.views [aria-pressed=true] { color: var(--fg); background: var(--surf); box-shadow: 0 1px 3px rgb(0 0 0 / .12); }
.viewscroll { overflow-x: auto; overscroll-behavior-x: contain; }
.kanban { display: flex; gap: 14px; padding: 4px 4px 14px; margin: -4px; }
.kanban .sec { flex: 0 0 min(300px, 94%); min-width: 0; border-radius: 16px; padding: 10px; background: var(--soft); }
.kanban .grid, .grid.rows { grid-template-columns: minmax(0, 1fr); }
.kanban .sechead { padding-inline: 4px; }
.kanban .dropzone.over { background: var(--surf); }
.sec h2, .card, .bhead h1 { overflow-wrap: anywhere; }
.grid.rows { gap: 0; container-type: inline-size; }
.card.listrow { flex-direction: row; align-items: center; gap: 10px; padding: 5px 6px; min-height: 44px; border-radius: 0; background: transparent; box-shadow: inset 0 -1px var(--line); color: var(--mut); font-size: 12px; white-space: nowrap; }
.listrow:hover { transform: none; background: var(--soft); }
.listrow strong, .snippet, .listrow .author { overflow: hidden; text-overflow: ellipsis; }
.listrow strong { flex: 1.4; font-size: 14px; font-weight: 500; color: var(--fg); }
.listrow .snippet { flex: 1; }
.listrow .author { width: 14%; }
.listrow .updated { width: 84px; text-align: right; }
.listrow .ico { vertical-align: middle; }
@container (max-width: 650px) {
  .listrow .snippet { display: none; }
  .card.listrow { gap: 6px; padding-inline: 2px; }
  .listrow .author { width: 18%; }
  .listrow .updated { width: auto; }
  .card.listrow.ask { display: grid; grid-template-columns: auto minmax(0, 1fr) auto auto; row-gap: 0; }
  .listrow.ask .author, .listrow.ask .updated { display: none; }
  .listrow.ask .chip { grid-row: 2; grid-column: 1 / 3; justify-self: start; }
  .listrow.ask .snippet { display: block; grid-row: 2; grid-column: 1 / -1; padding-left: 82px; }
  .listrow .btn[data-dismiss] { padding-inline: 7px; }
}
.filters { margin-bottom: 12px; }
.filters .btn { height: 30px; padding-inline: 16px; border-radius: 24px; }
.filters [aria-pressed=true] { background: var(--fg); color: var(--bg); }
@media (pointer: coarse) {
  /* Keep 44px tap targets without enlarging the visible controls. */
  .filters { row-gap: 14px; }
  .views .btn, .filters .btn { position: relative; }
  .views .btn::after, .filters .btn::after { content: ""; position: absolute; inset-inline: 0; height: 44px; }
}
.tableview table { width: 100%; border-collapse: collapse; text-align: left; font-size: 13px; }
.tableview th, .tableview td { border-bottom: 1px solid var(--line); padding: 10px 12px; font-weight: 400; overflow-wrap: anywhere; min-width: 96px; }
.tableview thead th { padding: 4px 0; color: var(--mut); }
.tableview th:first-child { min-width: 174px; }
.tableview td:last-child { white-space: nowrap; }
.tableview a { display: block; font-weight: 500; }
.tableview a:hover { text-decoration: underline; }
.tableview tbody tr:hover, .tableview thead button:hover { background: var(--soft); }
.tableview [aria-sort] { color: var(--fg); }

@media (max-width: 600px) {
  #actBtn { width: 44px; padding: 0; }
  #actBtn span { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .viewbar { justify-content: space-between; row-gap: 0; }
  .viewbar > .btn, .viewbar .mut { padding-inline: 6px; }
  .views [aria-pressed=true] { background: var(--fg); color: var(--bg); }
  .sec .sechead h2 { font-size: 14px; }
  .sechead .secmore { margin-left: auto; }
  .boardbody .card.ask > .prev { display: none; }
  .card.ask .sum { margin-top: 6px; font-size: 14px; color: var(--fg); }
  .card.ask .foot [data-dismiss] { margin-left: auto; }
  .card .foot { flex-wrap: wrap; }
  .card .foot .chip { white-space: normal; height: auto; min-height: 22px; padding-block: 4px; }
  .card .check { min-height: 44px; }

  .kanban { scroll-snap-type: x mandatory; scroll-padding-inline: 4px; }
  .is-dragging .kanban { scroll-snap-type: none; }
  .kanban .sec { flex-basis: 82vw; scroll-snap-align: start; }
  .kanban h2 span { background: var(--surf); border-radius: 6px; padding-inline: 6px; font-size: 12px; }

  .card.listrow { display: grid; grid-template-columns: auto minmax(0, 1fr) auto auto; gap: 2px 8px; padding: 9px 2px; white-space: normal; }
  .listrow strong { grid-column: 2 / 4; }
  .listrow .author { grid-column: 2; width: auto; }
  .listrow .updated { grid-column: 3; white-space: nowrap; }
  .listrow [data-more] { grid-column: 4; grid-row: 1 / 3; }
  .listrow.ask strong { grid-column: 2; }
  .listrow.ask [data-more] { grid-row: 1; }
  .listrow.ask .chip { align-self: start; }
  .listrow.ask .snippet { font-size: 13px; line-height: 22px; text-wrap: pretty; }

  .tableview .viewscroll {
    background: linear-gradient(to left, var(--bg) 60%, transparent) right / 36px 100% no-repeat local,
      linear-gradient(to left, var(--line), transparent) right / 14px 100% no-repeat scroll;
  }
  .tableview table { border-collapse: separate; border-spacing: 0; }
  .tableview th:first-child { position: sticky; left: 0; background: var(--bg); min-width: min(40vw, 190px); box-shadow: 1px 0 var(--line); }
  .tableview tbody th { padding: 0; }
  .tableview tbody a { padding: 12px 10px; min-height: 44px; font-weight: 500; }
  .tableview td { padding-inline: 8px; }
  .tableview thead button { padding-inline: 8px; }
  .tableview .kind { white-space: nowrap; }
}

.empty { text-align: center; padding: 80px 20px; color: var(--mut); max-width: 520px; margin: 0 auto; }
.empty h2 { display: block; color: var(--fg); margin: 14px 0 6px; font-size: 20px; letter-spacing: -.02em; }
.titlerow { display: flex; align-items: center; gap: 6px; }
.titlerow .btn { color: var(--mut); }
.titlerow .btn.danger { color: var(--bad); font-size: 13px; }
.rename { font: inherit; font-size: inherit; font-weight: inherit; letter-spacing: inherit; color: var(--fg); background: var(--surf); border: 1px solid var(--line); border-radius: 10px; padding: 2px 10px; min-width: 0; width: min(100%, 520px); }
.rename:focus { outline: 2px solid var(--sig); outline-offset: 1px; }

/* tack view */
.tackwrap { display: flex; flex: 1; min-height: 0; }
.stage { flex: 1; min-width: 0; background: var(--stage); display: flex; }
.stage iframe { flex: 1; width: 100%; border: 0; background: #fff; min-height: calc(100dvh - 56px); }
.stage .nativewrap { flex: 1; display: flex; justify-content: center; padding: 28px 16px; }
.stage .nativecard { width: 100%; max-width: 640px; background: var(--bg); border-radius: 16px; box-shadow: inset 0 0 0 1px var(--line); padding: 28px; display: flex; flex-direction: column; gap: 14px; align-self: flex-start; }
.stage .nativecard h1 { margin: 0; font-size: 26px; font-weight: 600; letter-spacing: -.025em; }
.panel { width: 340px; flex: none; box-shadow: inset 1px 0 0 var(--line); padding: 8px 12px; display: flex; flex-direction: column; gap: 8px; max-height: calc(100dvh - 56px); position: sticky; top: 56px; background: var(--bg); }
.panel.collapsed { width: auto; }
.panelactions { display: flex; flex-wrap: wrap; gap: 8px; }
.panelactions .btn { min-height: 44px; }
.panelbody { display: flex; flex-direction: column; gap: 14px; overflow-y: auto; padding: 4px; }
.tabs { display: flex; gap: 4px; }
.tab { font-size: 13px; font-weight: 500; border: 0; background: transparent; color: var(--mut); padding: 7px 10px; border-radius: 8px; cursor: pointer; }
.tab[aria-selected="true"] { background: var(--soft); color: var(--fg); }
.step { display: grid; grid-template-columns: 20px 1fr; gap: 10px; font-size: 13px; line-height: 1.45; padding-bottom: 12px; position: relative; }
.step::before { content: ""; position: absolute; left: 9.5px; top: 20px; bottom: 0; width: 1px; background: var(--line); }
.step:last-child::before { display: none; }
.step .dot { width: 20px; height: 20px; border-radius: 50%; display: grid; place-items: center; background: var(--soft); }
.step .dot svg { width: 12px; height: 12px; fill: none; stroke: var(--fg); stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }
.step .dot.wait::after { content: ""; width: 6px; height: 6px; border-radius: 50%; background: var(--mut); }
.step .dot.bad::after { content: ""; width: 6px; height: 6px; border-radius: 50%; background: var(--bad); }
.reply { margin-top: 6px; padding: 10px 12px; border-radius: 10px; background: var(--soft); font-size: 13.5px; }
.resp { padding-bottom: 6px; border-bottom: 1px solid var(--line); margin-bottom: 6px; }
.resp:last-child { border-bottom: 0; }
.ver { display: flex; justify-content: space-between; gap: 10px; font-size: 13px; padding: 8px 10px; border-radius: 9px; }
.ver.on { background: var(--soft); }
.tacktop .crumb.title { justify-content: center; }
.pager { display: flex; align-items: center; gap: 2px; font-size: 12.5px; }
@media (max-width: 600px) {
  .tacktop { flex-wrap: nowrap; gap: 2px; padding: 6px 8px; }
  .tacktop .back { width: 44px; padding: 0; } .tacktop .back span, .pager span { display: none; }
  .tacktop .crumb.title { justify-content: flex-start; font-size: 14px; } .tacktop .btn.primary { margin-left: 4px; }
}
@media (max-width: 960px) {
  .tackwrap { flex-direction: column; }
  .panel { display: none; }
}

/* menu */
.menu { position: fixed; z-index: 45; min-width: 196px; padding: 5px; border-radius: 12px; background: var(--bg); box-shadow: 0 0 0 1px var(--line), 0 16px 40px -16px rgb(0 0 0 / .35); display: flex; flex-direction: column; animation: tkmenu .15s var(--ease); }
.menu > * { display: flex; align-items: center; gap: 10px; min-height: 36px; padding: 0 10px; border: 0; border-radius: 8px; background: none; font-size: 13.5px; text-align: left; cursor: pointer; color: var(--fg); }
.menu > :hover, .menu > :focus-visible { background: var(--soft); outline: none; }
.menu > .danger { color: var(--bad); }
@media (pointer: coarse) { .menu > * { min-height: 44px; } }
@keyframes tkmenu { from { opacity: 0; transform: translateY(-4px) scale(.98); } }
@media (prefers-reduced-motion: reduce) { .menu { animation: none; } }
.cardmore { position: absolute; top: 8px; right: 8px; z-index: 2; width: 30px; height: 30px; border-radius: 8px; background: var(--surf); box-shadow: inset 0 0 0 1px var(--line); color: var(--mut); opacity: 0; }
.card:hover .cardmore, .cardmore[aria-expanded="true"] { opacity: 1; }
.cardmore:hover { color: var(--fg); }
.cardmore ~ div h3 { padding-right: 30px; }
@media (hover: none) { .cardmore { display: none; } }

/* sheet */
.scrim { position: fixed; inset: 0; background: var(--dim); z-index: 40; display: flex; align-items: flex-start; justify-content: flex-end; padding: 60px 16px 16px; }
.sheet { background: var(--bg); border-radius: 16px; width: min(400px, 100%); padding: 18px; box-shadow: 0 0 0 1px var(--line), 0 20px 60px -20px rgb(0 0 0 / .4); display: flex; flex-direction: column; gap: 14px; max-height: calc(100dvh - 80px); overflow-y: auto; }
dialog.details { position: fixed; inset: auto 0 0; margin: 0 auto; max-width: 100%; border: 0; border-radius: 20px 20px 0 0; color: var(--fg); }
dialog.details:not([open]) { display: none; }
dialog.details::backdrop { background: var(--dim); }
dialog.details .tab { min-height: 44px; }
.sheet h2 { margin: 0; font-size: 18px; letter-spacing: -.02em; }
.sheet .lbl { font-size: 12.5px; font-weight: 500; color: var(--mut); margin: 0 0 6px; }
.seg { display: grid; gap: 3px; padding: 3px; border-radius: 11px; background: var(--soft); }
.seg button { font-size: 13px; font-weight: 500; border: 0; border-radius: 8px; min-height: 36px; background: transparent; color: var(--mut); cursor: pointer; }
.seg button[aria-pressed="true"] { background: var(--bg); color: var(--fg); box-shadow: 0 1px 2px rgb(0 0 0 / .08), inset 0 0 0 1px var(--line); }
.linkbox { display: flex; align-items: center; gap: 8px; padding: 6px 6px 6px 12px; border-radius: 12px; box-shadow: inset 0 0 0 1px var(--line); }
.linkbox span { flex: 1; min-width: 0; font: 12.5px var(--mono); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.links .l { display: flex; align-items: center; gap: 10px; padding: 10px 0; font-size: 13px; }
.links .l + .l { box-shadow: inset 0 1px 0 var(--line); }
.linkbtn { border: 0; background: none; text-decoration: underline; text-underline-offset: 3px; cursor: pointer; font-size: 12.5px; font-weight: 500; min-height: 36px; padding: 0 4px; }
.scrim.center { align-items: center; justify-content: center; }
.sheethead { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
.sheethead p { margin: 2px 0 0; font-size: 13px; }
.sheethead .btn { margin: -6px -8px 0 0; color: var(--mut); }
.sheet .lbl span { font-weight: 400; }
.sheetfoot { display: flex; justify-content: flex-end; gap: 8px; margin-top: 2px; }
.field { display: block; width: 100%; min-width: 0; min-height: 40px; font: inherit; font-size: 14px; padding: 8px 11px; border-radius: 10px; border: 1px solid var(--line); background: var(--bg); color: var(--fg); }
.field:focus { outline: 2px solid var(--sig); outline-offset: -1px; }
select.field { appearance: none; cursor: pointer; padding-right: 34px;
  background: linear-gradient(45deg, transparent 50%, var(--mut) 50%) right 17px center / 5px 5px no-repeat, linear-gradient(135deg, var(--mut) 50%, transparent 50%) right 12px center / 5px 5px no-repeat, var(--bg); }
@media (pointer: coarse) { .field, .paste input { font-size: 16px; min-height: 44px; } }
@media (max-width: 600px) { .scrim, .scrim.center { align-items: flex-end; padding: 0; } .sheet { width: 100%; border-radius: 20px 20px 0 0; padding-bottom: max(18px, env(safe-area-inset-bottom)); } }

/* home and settings */
.page { max-width: 1120px; margin: 0 auto; padding: 32px 24px 80px; width: 100%; display: flex; flex-direction: column; gap: 34px; }
.page h1 { margin: 0; font-size: 26px; font-weight: 600; letter-spacing: -.025em; }
.need { display: flex; align-items: center; gap: 12px; padding: 12px 14px; border-radius: 12px; box-shadow: inset 0 0 0 1px var(--line); }
.need:hover { box-shadow: inset 0 0 0 1px var(--fg); }
.boards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr)); gap: 16px; }
.bcard { display: flex; flex-direction: column; gap: 12px; border-radius: 16px; padding: 8px 8px 14px; box-shadow: inset 0 0 0 1px var(--line); transition: box-shadow .15s; }
.bcard:hover { box-shadow: inset 0 0 0 1px var(--fg); }
.bcard > div:last-child { padding: 0 6px; }
.cover { aspect-ratio: 16 / 10; border-radius: 10px; background: var(--soft); padding: 10px; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); grid-template-rows: repeat(2, minmax(0, 1fr)); gap: 6px; }
.tile { border-radius: 7px; background: var(--bg); box-shadow: inset 0 0 0 1px var(--line); padding: 7px; font-size: 10.5px; line-height: 1.2; color: var(--mut); overflow: hidden; }
.tile.ink { background: var(--fg); color: var(--bg); box-shadow: none; font-weight: 600; }
.board-mark { display: inline-block; width: 13px; height: 13px; flex: none; border-radius: 4px; box-shadow: inset 0 0 0 1px rgb(0 0 0 / .06); }
.bcard .board-mark { margin-right: 8px; vertical-align: -1px; }
.needs-sheet { overscroll-behavior: contain; gap: 8px; }
.needs-sheet section > a, .questions > div, .board-line, .home-head, .home-pager { display: flex; align-items: center; gap: 10px; }
.needs-sheet section > a { font-weight: 600; padding: 8px 0; overflow-wrap: anywhere; }
.questions > div, .board-line { box-shadow: inset 0 -1px var(--line); overflow-wrap: anywhere; }
.questions a, .line-title { flex: 1; min-width: 0; }
.questions a { padding: 6px 0; font-weight: 500; }
.questions .mut { display: block; font-size: 12px; font-weight: 400; }
.questions .btn { background: transparent; color: var(--mut); padding: 0 4px; }
.home-head { justify-content: space-between; }
@media (max-width: 960px) {
  .home-page { padding: 14px 16px max(12px, env(safe-area-inset-bottom)); gap: 20px; }
  .home-head h2 { font-size: 21px; letter-spacing: -.03em; }
  .home-head h2 span { font-size: 14px; }
  #homeNeeds { border-radius: 24px; height: 40px; padding: 0 10px 0 14px; gap: 8px; }
  .home-views { grid-template-columns: repeat(4, 1fr); margin: 12px 0; }
  .board-line { min-height: 50px; padding: 8px 4px; font-weight: 500; }
  .board-line .ico, #homeNeeds .ico { color: var(--mut); }
  .home-pages { display: flex; overflow-x: auto; scroll-snap-type: x mandatory; scrollbar-width: none; }
  .home-pages > div { flex: 0 0 100%; scroll-snap-align: start; scroll-snap-stop: always; display: grid; grid-template-columns: repeat(var(--columns), minmax(0, 1fr)); grid-auto-rows: 110px; }
  .home-pages a { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 10px 3px 0; outline-offset: -2px; }
  .board-icon { position: relative; display: grid; place-items: center; width: 60px; height: 60px; border-radius: 17px; font-size: 22px; font-weight: 500; letter-spacing: -.04em; color: var(--board-fg); box-shadow: inset 0 0 0 1px rgb(0 0 0 / .045); }
  .board-icon .chip { position: absolute; top: -6px; right: -6px; box-shadow: 0 0 0 2px var(--bg); letter-spacing: normal; }
  .board-label { font-size: 12px; line-height: 15px; text-align: center; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
  .home-pager { justify-content: center; color: var(--mut); font-size: 13px; font-variant-numeric: tabular-nums; }
  .home-stack { margin: 42px auto 14px; position: relative; max-width: 360px; touch-action: pan-y pinch-zoom; }
  .home-stack > * { border-radius: 24px; box-shadow: 0 0 0 1px var(--bg), 0 4px 14px rgb(0 0 0 / .06); }
  .home-stack > div { position: absolute; inset: calc(-12px * var(--depth)) calc(12px * var(--depth)) 50%; }
  .home-stack a { display: flex; flex-direction: column; position: relative; padding: 24px; min-height: clamp(200px, 42dvh, 400px); color: var(--board-fg); overflow-wrap: anywhere; }
  .home-stack a > span:first-child { font: 500 60px/1.2 var(--font); letter-spacing: -.06em; opacity: .6; margin-bottom: auto; }
  .home-stack .chip { position: absolute; top: 22px; right: 22px; }
  .home-stack strong { font-size: 26px; letter-spacing: -.03em; font-weight: 600; }
  @media (prefers-reduced-motion: no-preference) {
    .home-stack a { animation: flip-in .22s var(--ease); }
    @keyframes flip-in { from { transform: translateY(-10px) scale(.96); } }
  }
}
.agent { border-radius: 16px; box-shadow: inset 0 0 0 1px var(--line); padding: 18px; display: flex; flex-direction: column; gap: 14px; }
.facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr)); gap: 10px; }
.fact { border-radius: 12px; background: var(--soft); padding: 12px 14px; display: flex; flex-direction: column; gap: 4px; }
.fact .linkbtn { align-self: flex-start; margin: 2px 0 -8px -4px; }
.testrow { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 13px; }
.testrow .linkbtn { min-height: 0; padding: 0 2px; color: var(--mut); }
.addr { font: 12.5px/1.5 var(--mono); padding: 9px 11px; border-radius: 10px; background: var(--soft); color: var(--mut); word-break: break-all; }
.keyask { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 8px 8px 8px 14px; border-radius: 12px; background: var(--soft); font-size: 13.5px; font-weight: 500; }
.keyask span { flex: 1 1 160px; min-width: 0; }
.testrow .ok { color: var(--ok); } .testrow .bad { color: var(--bad); }
.sharerow { display: flex; gap: 10px; align-items: flex-start; font-size: 13.5px; min-height: 44px; }
.sharerow input { width: 18px; height: 18px; margin: 1px 0 0; flex: none; accent-color: var(--fg); cursor: pointer; }
.sharerow label { font-weight: 500; display: block; cursor: pointer; }
.sharerow .mut { font-size: 12.5px; display: block; }
.fact .k { font-size: 12px; color: var(--mut); } .fact .v { font-size: 13.5px; font-weight: 500; } .fact .d { font-size: 12.5px; color: var(--mut); }
.toast { position: fixed; left: 50%; bottom: 22px; transform: translate(-50%, 16px); opacity: 0; background: var(--fg); color: var(--bg); padding: 10px 16px; border-radius: 99px; font-weight: 500; font-size: 13px; transition: all .2s var(--ease); pointer-events: none; z-index: 60; width: max-content; max-width: calc(100vw - 32px); }
.toast.show { opacity: 1; transform: translate(-50%, 0); }
.toast.act { display: flex; align-items: center; gap: 12px; padding: 5px 5px 5px 16px; }
.toast.act.show { pointer-events: auto; }
.toast button { border: 0; border-radius: 99px; padding: 0 12px; min-height: 30px; font: inherit; font-weight: 600; cursor: pointer; color: inherit; background: color-mix(in srgb, var(--bg) 18%, transparent); }
@media (pointer: coarse) { .toast button { min-height: 38px; } }
.signin { min-height: 100dvh; display: grid; place-items: center; padding: 16px; text-align: center; }
.signin > div { max-width: 420px; display: flex; flex-direction: column; gap: 10px; align-items: center; }
.signin h1 { margin: 8px 0 0; font-size: 24px; letter-spacing: -.02em; }
.signin p { margin: 0; color: var(--mut); }
.paste { margin-top: 28px; padding-top: 22px; border-top: 1px solid var(--line); width: 100%; display: flex; flex-direction: column; gap: 10px; font-size: 13px; color: var(--mut); }
.paste > div { display: flex; gap: 8px; }
.paste input { flex: 1; min-width: 0; font: inherit; font-size: 14px; color: var(--fg); background: var(--surf); border: 1px solid var(--line); border-radius: 10px; padding: 8px 12px; }
.paste input:focus { outline: 2px solid var(--sig); outline-offset: 1px; }
`;
