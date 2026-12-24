// Tack's own pages: home, board, tack and settings. Plain JavaScript, no framework.
(() => {
  "use strict";
  const C = window.__TACK__ || {};
  const app = document.getElementById("app");

  // ---- helpers ---------------------------------------------------------------
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const api = async (path, opts = {}) => {
    const res = await fetch(path, {
      ...opts,
      credentials: "same-origin",
      headers: { "content-type": "application/json", ...(C.share ? { "x-tack-share": C.share } : {}), ...(opts.headers || {}) },
      body: opts.body && typeof opts.body !== "string" ? JSON.stringify(opts.body) : opts.body,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Something went wrong");
    return data;
  };
  let toastTimer;
  // A short message at the bottom. With an action, such as Undo, it stays longer and takes clicks.
  const toast = (text, action) => {
    const el = document.getElementById("toast");
    el.replaceChildren(text);
    el.classList.toggle("act", !!action);
    if (action) {
      const b = document.createElement("button");
      b.type = "button"; b.textContent = action.label;
      b.onclick = () => { el.classList.remove("show"); action.run(); };
      el.append(b);
    }
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), action ? 8000 : 2200);
  };
  const undoRemove = (text, u) => toast(text, { label: "Undo", run: async () => {
    try { await api(`/ui/b/${u.board}/t/${u.tack}/restore`, { method: "POST" }); toast("Brought back"); } catch (e) { toast(e.message); }
  } });
  // A toast that waits for the next page, for actions that leave the page they happened on.
  const flash = (text, undo) => { try { sessionStorage.setItem("tack:flash", JSON.stringify({ text, undo })); } catch {} };
  (() => {
    let f = null;
    try { f = JSON.parse(sessionStorage.getItem("tack:flash") || "null"); sessionStorage.removeItem("tack:flash"); } catch {}
    if (f) setTimeout(() => (f.undo ? undoRemove(f.text, f.undo) : toast(f.text)), 300);
  })();
  // Swaps an element's text for an input. Enter or leaving the field saves; Escape cancels.
  const inlineRename = (el, current, save, redraw, max = 80) => {
    const input = document.createElement("input");
    input.className = "rename"; input.value = current; input.maxLength = max; input.setAttribute("aria-label", "New name");
    el.replaceWith(input); input.focus(); input.select();
    let done = false;
    const finish = async (keep) => {
      if (done) return; done = true;
      const v = input.value.trim();
      if (keep && v && v !== current) { try { await save(v); toast("Renamed"); } catch (e) { toast(e.message); } }
      redraw();
    };
    input.onkeydown = (e) => { if (e.key === "Enter") finish(true); if (e.key === "Escape") finish(false); };
    input.onblur = () => finish(true);
  };
  if (new URLSearchParams(location.search).has("signed-in")) {
    history.replaceState(null, "", location.pathname);
    setTimeout(() => toast("You're signed in on this browser"), 300);
  }
  const ago = (t) => {
    if (!t) return "";
    const s = Math.max(1, Math.round((Date.now() - t) / 1000));
    if (s < 45) return "just now";
    const m = Math.round(s / 60); if (m < 60) return m + " min ago";
    const h = Math.round(m / 60); if (h < 36) return h + (h === 1 ? " hour ago" : " hours ago");
    const d = Math.round(h / 24); return d === 1 ? "yesterday" : d + " days ago";
  };
  const until = (t) => {
    const h = Math.round((t - Date.now()) / 3600000);
    if (h < 1) return "in under an hour";
    if (h < 36) return "in " + h + (h === 1 ? " hour" : " hours");
    return "in " + Math.round(h / 24) + " days";
  };
  const initial = (name) => (String(name || "?").trim()[0] || "?").toUpperCase();
  const tackHref = (id) => (C.share ? `/s/${C.share}/t/${id}` : `/b/${C.boardId}/t/${id}`);
  const boardHref = () => (C.share ? `/s/${C.share}` : `/b/${C.boardId}`);
  const plural = (n, one, many) => n + " " + (n === 1 ? one : many);
  const theme = () => document.documentElement.dataset.theme || "system";
  // On a share link, "You" (the owner's own label) is someone else, and the agent isn't the viewer's.
  const person = (name) => (!C.owner && name === "You" ? "The owner" : name);
  const yourAgent = C.owner ? "your agent" : "the agent";
  const cap = (s) => s[0].toUpperCase() + s.slice(1);
  // How a share link reads in a list. With boardTitle (Settings), it says which board it opens.
  const shareLine = (l, boardTitle) => {
    const what = l.tack_id ? l.tack_title || "A tack" : boardTitle || "Whole board";
    const meta = [l.label ? what : null, l.tack_id ? (boardTitle ? `one tack on ${boardTitle}` : "one tack") : boardTitle ? "whole board" : null,
      l.access === "respond" ? "can respond" : "view only", l.expires_at ? "ends " + until(l.expires_at) : "never expires",
      l.last_opened_at ? "opened " + ago(l.last_opened_at) : "not opened yet"].filter(Boolean);
    return `<div class="l"><div style="flex:1;min-width:0"><div style="font-weight:500">${esc(l.label || what)}</div><div class="mut" style="font-size:12px">${esc(meta.join(" · "))}</div></div><button class="linkbtn" data-revoke="${l.id}">Revoke</button></div>`;
  };

  const I = {
    pin: '<svg viewBox="0 0 64 64" width="20" height="20" aria-hidden="true"><defs><mask id="tk-gloss" maskUnits="userSpaceOnUse" x="0" y="0" width="64" height="64"><rect width="64" height="64" fill="#fff"/><path d="M17.25 24.72A12.5 12.5 0 0 1 26.83 16.69" fill="none" stroke="#000" stroke-width="4.5" stroke-linecap="round"/></mask></defs><path fill="currentColor" fill-rule="evenodd" opacity=".22" d="M16 35a19 19 0 1 0 38 0a19 19 0 1 0 -38 0ZM10 29a19 19 0 1 0 38 0a19 19 0 1 0 -38 0Z"/><circle cx="29" cy="29" r="19" fill="currentColor" mask="url(#tk-gloss)"/></svg>',
    back: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"></path></svg>',
    next: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"></path></svg>',
    plus: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"></path></svg>',
    pulse: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h4l3-7 4 14 3-7h2"></path></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="M5 12l4 4L19 7"></path></svg>',
    gear: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h9M17 7h3M4 12h3M11 12h9M4 17h11M19 17h1"></path><circle cx="15" cy="7" r="2"></circle><circle cx="9" cy="12" r="2"></circle><circle cx="17" cy="17" r="2"></circle></svg>',
    trash: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"></path></svg>',
    pencil: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4z"></path><path d="M13.5 6.5l4 4"></path></svg>',
    open: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"></path></svg>',
    x: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"></path></svg>',
    more: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5.5" cy="12" r="1.4" fill="currentColor" stroke="none"></circle><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"></circle><circle cx="18.5" cy="12" r="1.4" fill="currentColor" stroke="none"></circle></svg>',
    move: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h12M12 7l5 5-5 5M20 5v14"></path></svg>',
    up: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"></path></svg>',
    down: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M6 13l6 6 6-6"></path></svg>',
    key: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="15" r="4"></circle><path d="M11 12l8-8M16 7l3 3M14 9l2 2"></path></svg>',
  };
  const KIND = {
    page: ["Page", '<rect x="4" y="4" width="16" height="16" rx="3"></rect><path d="M8 9h8M8 13h8M8 17h5"></path>'],
    app: ["App", '<rect x="3" y="4" width="18" height="16" rx="3"></rect><path d="M3 9h18M7 6.5h.01"></path>'],
    doc: ["Doc", '<path d="M6 3h9l4 4v14H6z"></path><path d="M9 12h7M9 16h5"></path>'],
    deck: ["Deck", '<rect x="3" y="5" width="18" height="12" rx="2"></rect><path d="M12 17v3M8 20h8"></path>'],
    file: ["File", '<path d="M6 3h9l4 4v14H6z"></path>'],
    note: ["Note", '<path d="M5 4h14v12l-4 4H5z"></path><path d="M15 20v-4h4"></path>'],
    checklist: ["Checklist", '<path d="M5 12l4 4L19 6"></path>'],
    poll: ["Poll", '<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"></path>'],
    link: ["Link", '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"></path><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"></path>'],
  };
  // With `by`, the bot that made it, when several bots share one connection: "Page · by Scout".
  const kindLabel = (k, by) => `<span class="kind"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${(KIND[k] || KIND.page)[1]}</svg>${(KIND[k] || KIND.page)[0]}${by ? ` · by ${esc(by)}` : ""}</span>`;
  const freeform = (k) => ["page", "app", "doc", "deck", "file"].includes(k);

  // ---- live connection ---------------------------------------------------------
  function live(onMessage) {
    let ws, tries = 0, poll;
    const open = () => {
      const proto = location.protocol === "https:" ? "wss:" : "ws:";
      ws = new WebSocket(`${proto}//${location.host}/ui/b/${C.boardId}/live${C.share ? "?s=" + encodeURIComponent(C.share) : ""}`);
      ws.onopen = () => { tries = 0; clearInterval(poll); poll = null; };
      ws.onmessage = (e) => { if (e.data === "pong") return; try { onMessage(JSON.parse(e.data)); } catch {} };
      ws.onclose = () => {
        if (!poll) poll = setInterval(() => onMessage({ t: "changed", quiet: true }), 15000);
        setTimeout(open, Math.min(30000, 1000 * 2 ** tries++));
      };
    };
    open();
    setInterval(() => { if (ws && ws.readyState === 1) ws.send("ping"); }, 30000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) onMessage({ t: "changed", quiet: true }); });
  }

  function debounce(fn, ms) {
    let t;
    return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  }

  // ---- shared chrome -----------------------------------------------------------
  function sidebar(activeId, home) {
    if (!C.owner) return "";
    const boards = home ? home.boards : [];
    return `<nav class="side" aria-label="Boards">
      <a class="brand" href="/">${I.pin}tack</a>
      <div style="display:flex;flex-direction:column;gap:2px">
        <div class="navlabel">Boards</div>
        ${boards.map((b) => `<a class="nav${b.id === activeId ? " on" : ""}" href="/b/${b.id}"><span class="grow">${esc(b.title)}</span>${b.needs_you ? `<span class="chip inv">${b.needs_you}</span>` : b.working ? `<span class="dots" title="${esc(b.working)}"><i></i><i></i><i></i></span>` : ""}</a>`).join("")}
        <button class="nav" id="newBoard" style="border:0;background:none;color:var(--mut);cursor:pointer;text-align:left">${I.plus}New board</button>
      </div>
      <div style="margin-top:auto"><a class="nav" href="/settings">${I.gear}Settings</a></div>
    </nav>`;
  }

  function bindSidebar() {
    const nb = document.getElementById("newBoard");
    if (nb) nb.onclick = () => boardSheet(null);
  }

  function presenceHTML(p) {
    if (!p) return "";
    const out = [];
    if (p.agent) out.push(`<span class="av" title="${esc(p.agent.name)} is working">${esc(initial(p.agent.name))}<span class="pulse"></span></span>`);
    for (const v of p.viewers || []) if (v !== C.viewer) out.push(`<span class="av" title="${esc(person(v))} is here">${esc(initial(person(v)))}</span>`);
    return out.join("");
  }

  // ---- sheets ---------------------------------------------------------------------
  // A sheet is a dialog: a popover on desktop (centered when `center`), a bottom sheet on phones.
  // Escape, a [data-close] button or a tap outside closes it, and focus goes back where it was.
  function openSheet({ center = false } = {}) {
    const scrim = document.createElement("div");
    scrim.className = "scrim" + (center ? " center" : "");
    const back = document.activeElement;
    const onKey = (e) => { if (e.key === "Escape") close(); };
    const close = () => { scrim.remove(); document.removeEventListener("keydown", onKey); if (back && document.body.contains(back)) back.focus(); };
    scrim.addEventListener("click", (e) => { if (e.target === scrim || e.target.closest("[data-close]")) close(); });
    document.addEventListener("keydown", onKey);
    document.body.appendChild(scrim);
    return { scrim, close };
  }
  const sheetHead = (title, sub) => `<div class="sheethead"><div><h2>${esc(title)}</h2>${sub ? `<p class="mut">${sub}</p>` : ""}</div><button type="button" class="btn ghost icon" data-close aria-label="Close">${I.x}</button></div>`;

  // ---- an agent's webhook --------------------------------------------------------------
  const wakeFailure = (name, r) => !r.status ? `Tack couldn't reach ${name}'s webhook. Check the address and try again.`
    : `${name}'s webhook answered ${r.status}. ${r.status === 401 || r.status === 403 ? "Check the key and try again." : r.status === 404 ? "Check the address and try again." : "Try again in a moment."}`;
  // Saving a webhook sends a test wake-up first, and it's saved only if the agent's service answers.
  // Otherwise `out` says what happened, with a quiet "Save anyway".
  async function saveWebhook(agent, body, out, done) {
    out.parentElement.hidden = false; out.className = "mut"; out.textContent = "Sending a test…";
    try {
      const r = await api(`/ui/agents/${agent.id}/wake`, { method: "PATCH", body });
      if (r.saved) { done(body.anyway ? "Webhook saved" : `${agent.name} is connected`); return; }
      out.className = "bad";
      out.innerHTML = `${esc(wakeFailure(agent.name, r))} <button type="button" class="linkbtn" data-anyway>Save anyway</button>`;
      out.querySelector("[data-anyway]").onclick = () => saveWebhook(agent, { ...body, anyway: true }, out, done);
    } catch (e) { out.className = "bad"; out.textContent = e.message; }
  }
  // "Use this for all my Grok Bot agents": only for an agent whose product Tack knows.
  const shareBox = (agent) => agent.platform ? `<div class="sharerow"><input type="checkbox" id="shareWake" aria-describedby="shareHint"${agent.wake_shared ? " checked" : ""}>
      <div><label for="shareWake">Use this for all my ${esc(agent.platform.name)} agents</label><span class="mut" id="shareHint">Your other ${esc(agent.platform.name)} agents that have no webhook of their own wake through this one too. Each wake-up says who it's for, so ${esc(agent.name)} can pass it on.</span></div></div>` : "";
  const shareValue = (root) => { const box = root.querySelector("#shareWake"); return box ? box.checked : undefined; };
  // One paste: the agent sent its webhook address, and the key from its service is all that's missing.
  function keySheet(agent, onSaved) {
    const { scrim, close } = openSheet({ center: true });
    scrim.innerHTML = `<form class="sheet" role="dialog" aria-label="Connect ${esc(agent.name)}">
      ${sheetHead(`Connect ${agent.name}`, `So Tack can wake ${esc(agent.name)} the moment you respond, paste the key from its webhook.`)}
      <div><div class="lbl">Webhook address</div><div class="addr">${esc(agent.wake_url)}</div></div>
      <div><label class="lbl" for="wakeKey">Key</label><input class="field mono" id="wakeKey" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Paste the key">
        <p class="mut" style="margin:6px 0 0;font-size:12.5px">Tack keeps it to itself and never shows it again.</p></div>
      ${shareBox(agent)}
      <div class="testrow" hidden><span id="wakeResult" role="status"></span></div>
      <div class="sheetfoot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" type="submit">Save</button></div></form>`;
    const key = scrim.querySelector("#wakeKey"), submit = scrim.querySelector("[type=submit]");
    key.focus();
    scrim.querySelector("form").onsubmit = async (e) => {
      e.preventDefault();
      if (!key.value.trim()) { toast("Paste the key first"); key.focus(); return; }
      submit.disabled = true;
      await saveWebhook(agent, { method: "webhook", url: agent.wake_url, key: key.value.trim(), share: shareValue(scrim) }, scrim.querySelector("#wakeResult"), (text) => { close(); toast(text); onSaved(); });
      submit.disabled = false;
    };
  }
  // While an agent's webhook waits for its key, home and boards say so. Opens keySheet.
  const keyBanner = (waiting) => (waiting || []).map((a) => `<div class="keyask" role="status">${I.key}<span>${esc(a.name)}'s webhook needs its key.</span><button class="btn primary" data-connect="${a.id}">Paste key</button></div>`).join("");
  const bindKeyButtons = (root, agents, onSaved) => root.querySelectorAll("[data-connect]").forEach((b) => (b.onclick = () => keySheet(agents.find((a) => a.id === b.dataset.connect), onSaved)));

  // Makes a board, or edits one's name and description.
  function boardSheet(board, onSaved) {
    const { scrim, close } = openSheet({ center: true });
    scrim.innerHTML = `<form class="sheet" role="dialog" aria-label="${board ? "Edit board" : "New board"}">
      ${sheetHead(board ? "Edit board" : "New board")}
      <div><label class="lbl" for="boardName">Name</label><input class="field" id="boardName" maxlength="120" placeholder="Lisbon trip" autocomplete="off" value="${esc(board ? board.title : "")}"></div>
      <div><label class="lbl" for="boardDesc">Description <span>(optional)</span></label><input class="field" id="boardDesc" maxlength="400" placeholder="What it's for, in a line" autocomplete="off" value="${esc((board && board.description) || "")}"></div>
      <div class="sheetfoot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" type="submit">${board ? "Save" : "Create board"}</button></div>
    </form>`;
    const name = scrim.querySelector("#boardName"), desc = scrim.querySelector("#boardDesc"), submit = scrim.querySelector("[type=submit]");
    name.focus();
    scrim.querySelector("form").onsubmit = async (e) => {
      e.preventDefault();
      const title = name.value.trim(), description = desc.value.trim();
      if (!title) { toast("Give the board a name"); name.focus(); return; }
      submit.disabled = true;
      try {
        if (!board) { location.href = `/b/${(await api("/ui/boards", { method: "POST", body: { title, description } })).id}`; return; }
        await api(`/ui/b/${board.id}`, { method: "PATCH", body: { title, description: description || null } });
        close(); toast("Saved"); if (onSaved) onSaved();
      } catch (err) { submit.disabled = false; toast(err.message); }
    };
  }

  // Names a new section at the end of the board, or renames one. A renamed section keeps its tacks.
  function sectionSheet(board, current, onSaved) {
    const { scrim, close } = openSheet({ center: true });
    const what = current ? "Rename section" : "New section";
    scrim.innerHTML = `<form class="sheet" role="dialog" aria-label="${what}">${sheetHead(what)}
      <div><label class="lbl" for="sectionName">Name</label><input class="field" id="sectionName" maxlength="60" placeholder="Plans" autocomplete="off" value="${esc(current || "")}"></div>
      <div class="sheetfoot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" type="submit">${current ? "Rename" : "Add section"}</button></div></form>`;
    const input = scrim.querySelector("#sectionName"), submit = scrim.querySelector("[type=submit]");
    input.focus(); input.select();
    scrim.querySelector("form").onsubmit = async (e) => {
      e.preventDefault();
      const name = input.value.trim();
      if (!name) { toast("Give the section a name"); input.focus(); return; }
      if (name === current) { close(); return; }
      if (board.sections.includes(name)) { toast(`There's already a section called “${name}”`); input.focus(); return; }
      submit.disabled = true;
      try {
        await api(`/ui/b/${board.id}`, { method: "PATCH", body: current ? { rename_sections: { [current]: name } } : { sections: [...board.sections, name] } });
        close(); toast(current ? "Renamed" : "Section added"); onSaved(name);
      } catch (err) { submit.disabled = false; toast(err.message); }
    };
  }

  // ---- menus ---------------------------------------------------------------------
  // A short list of actions under a button. Escape, a click elsewhere or picking one closes it.
  let closeMenu = null;
  function openMenu(btn, items, { align = "end" } = {}) {
    const wasOpen = closeMenu && closeMenu.btn === btn;
    if (closeMenu) closeMenu();
    if (wasOpen) return;
    const m = document.createElement("div");
    m.className = "menu"; m.setAttribute("role", "menu");
    m.innerHTML = items.map((it, i) => it.href
      ? `<a role="menuitem" href="${esc(it.href)}" target="_blank" rel="noopener" data-i="${i}">${it.icon}${esc(it.label)}</a>`
      : `<button role="menuitem" type="button" data-i="${i}"${it.danger ? ' class="danger"' : ""}>${it.icon}${esc(it.label)}</button>`).join("");
    document.body.appendChild(m);
    // It follows its button when the page scrolls, and goes away with it. It lines up with the button's
    // right edge, or its left edge with align "start", and stays on screen.
    const place = () => {
      if (!document.body.contains(btn)) { close(); return; }
      const r = btn.getBoundingClientRect();
      const left = align === "start" ? r.left : r.right - m.offsetWidth;
      m.style.top = `${Math.min(r.bottom + 6, innerHeight - m.offsetHeight - 8)}px`;
      m.style.left = `${Math.min(Math.max(8, left), innerWidth - m.offsetWidth - 8)}px`;
    };
    const outside = (e) => { if (!m.contains(e.target) && !btn.contains(e.target)) close(); };
    const key = (e) => {
      const els = [...m.querySelectorAll("[role=menuitem]")], i = els.indexOf(document.activeElement);
      if (e.key === "Escape") { e.stopPropagation(); close(); btn.focus(); }
      else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); els[(i + (e.key === "ArrowDown" ? 1 : els.length - 1)) % els.length].focus(); }
      else if (e.key === "Tab") close();
    };
    const close = () => {
      m.remove(); btn.setAttribute("aria-expanded", "false"); closeMenu = null;
      document.removeEventListener("pointerdown", outside, true); document.removeEventListener("keydown", key, true);
      removeEventListener("scroll", place, true); removeEventListener("resize", place);
    };
    close.btn = btn;
    closeMenu = close;
    m.onclick = (e) => { const el = e.target.closest("[data-i]"); if (!el) return; close(); const it = items[el.dataset.i]; if (it.run) it.run(); };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", key, true);
    addEventListener("scroll", place, true); addEventListener("resize", place);
    place();
    btn.setAttribute("aria-expanded", "true");
    m.querySelector("[role=menuitem]").focus({ preventScroll: true });
  }

  // The owner's actions on one tack, on its card and in the tack view.
  const tackMenu = (boardId, tack, { contentUrl, onChange, onRemoved } = {}) => [
    { label: "Rename", icon: I.pencil, run: () => renameTack(boardId, tack, onChange) },
    { label: "Move", icon: I.move, run: () => moveTack(boardId, tack, onChange) },
    ...(contentUrl ? [{ label: "Open on its own", icon: I.open, href: contentUrl }] : []),
    { label: "Remove", icon: I.trash, danger: true, run: () => removeTack(boardId, tack, onRemoved) },
  ];

  function renameTack(boardId, tack, onDone) {
    const { scrim, close } = openSheet({ center: true });
    scrim.innerHTML = `<form class="sheet" role="dialog" aria-label="Rename tack">${sheetHead("Rename tack")}
      <div><label class="lbl" for="tackName">Name</label><input class="field" id="tackName" maxlength="140" autocomplete="off" value="${esc(tack.title)}"></div>
      <div class="sheetfoot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" type="submit">Rename</button></div></form>`;
    const input = scrim.querySelector("#tackName");
    input.select();
    scrim.querySelector("form").onsubmit = async (e) => {
      e.preventDefault();
      const title = input.value.trim();
      if (!title) { toast("Give the tack a name"); input.focus(); return; }
      if (title === tack.title) { close(); return; }
      try { await api(`/ui/b/${boardId}/t/${tack.id}`, { method: "PATCH", body: { title } }); close(); toast("Renamed"); if (onDone) onDone({ board_id: boardId }); }
      catch (err) { toast(err.message); }
    };
  }

  // Another section of this board, or another board, and where in it. Moving to another board keeps the tack's history.
  function moveTack(boardId, tack, onDone) {
    const { scrim, close } = openSheet({ center: true });
    scrim.innerHTML = `<form class="sheet" role="dialog" aria-label="Move tack">${sheetHead("Move tack", esc(tack.title))}
      <div><label class="lbl" for="moveBoard">Board</label><select class="field" id="moveBoard" disabled><option>Loading…</option></select></div>
      <div><label class="lbl" for="moveSection">Section</label><select class="field" id="moveSection" disabled></select>
        <input class="field" id="newSection" placeholder="Name the new section" aria-label="New section name" maxlength="60" autocomplete="off" hidden style="margin-top:8px"></div>
      <div id="placeWrap" hidden><label class="lbl" for="movePlace">Place</label><select class="field" id="movePlace"></select></div>
      <div class="sheetfoot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" type="submit" disabled>Move</button></div></form>`;
    const boardSel = scrim.querySelector("#moveBoard"), secSel = scrim.querySelector("#moveSection"), newSec = scrim.querySelector("#newSection"), submit = scrim.querySelector("[type=submit]");
    const placeWrap = scrim.querySelector("#placeWrap"), placeSel = scrim.querySelector("#movePlace");
    let boards = [], target = null, places = [], start = 0;
    const pickedSection = () => (secSel.selectedOptions[0].hasAttribute("data-new") ? newSec.value.trim() || null : secSel.value || null);
    // "At the top", then "After" each tack the section shows, so the last choice is the end.
    const fillPlaces = () => {
      const sec = secSel.selectedOptions[0].hasAttribute("data-new") ? undefined : secSel.value || null;
      const shown = sec === undefined ? [] : target.tacks.filter((t) => (t.section || null) === sec && !(t.card && t.card.ask));
      const others = shown.filter((t) => t.id !== tack.id);
      places = [{ label: "At the top", before: others[0] ? others[0].id : null }, ...others.map((t, i) => ({ label: `After “${t.title}”`, before: others[i + 1] ? others[i + 1].id : null }))];
      const here = boardSel.value === boardId && sec === (tack.section || null) ? shown.findIndex((t) => t.id === tack.id) : -1;
      start = here >= 0 ? here : places.length - 1;
      placeSel.innerHTML = places.map((p, i) => `<option value="${i}"${i === start ? " selected" : ""}>${esc(p.label)}</option>`).join("");
      placeWrap.hidden = !others.length;
    };
    const loadSections = async () => {
      secSel.disabled = submit.disabled = true;
      try {
        target = await api(`/ui/b/${boardSel.value}`);
        const current = boardSel.value === boardId ? tack.section : null;
        secSel.innerHTML = `<option value="">No section</option>${(target.board.sections || []).map((x) => `<option${x === current ? " selected" : ""}>${esc(x)}</option>`).join("")}<option value="" data-new>New section…</option>`;
        newSec.hidden = true;
        fillPlaces();
        secSel.disabled = submit.disabled = false;
      } catch (err) { toast(err.message); }
    };
    boardSel.onchange = loadSections;
    secSel.onchange = () => { newSec.hidden = !secSel.selectedOptions[0].hasAttribute("data-new"); fillPlaces(); if (!newSec.hidden) newSec.focus(); };
    api("/ui/home").then(async (home) => {
      boards = home.boards;
      boardSel.innerHTML = boards.map((b) => `<option value="${esc(b.id)}"${b.id === boardId ? " selected" : ""}>${esc(b.title)}${b.id === boardId ? " (this board)" : ""}</option>`).join("");
      boardSel.disabled = false;
      await loadSections();
      boardSel.focus();
    }).catch((err) => toast(err.message));
    scrim.querySelector("form").onsubmit = async (e) => {
      e.preventDefault();
      const to = boardSel.value, section = pickedSection(), place = Number(placeSel.value);
      const sameSection = to === boardId && section === (tack.section || null);
      if (sameSection && (placeWrap.hidden || place === start)) { close(); return; }
      submit.disabled = true;
      try {
        const res = await api(`/ui/b/${boardId}/t/${tack.id}/move`, { method: "POST", body: { board_id: to, section, before: placeWrap.hidden ? undefined : places[place].before } });
        close();
        const where = to !== boardId ? (boards.find((b) => b.id === to) || {}).title : section;
        if (onDone) onDone(res, sameSection ? "Moved" : where ? `Moved to ${where}` : "Moved out of its section");
      } catch (err) { submit.disabled = false; toast(err.message); }
    };
  }

  // Removing archives the tack, so Undo can bring it back. Without onRemoved, it leaves for the board.
  async function removeTack(boardId, tack, onRemoved) {
    try { await api(`/ui/b/${boardId}/t/${tack.id}`, { method: "DELETE" }); }
    catch (e) { toast(e.message); return; }
    const text = `Removed “${tack.title}”`, undo = { board: boardId, tack: tack.id };
    if (onRemoved) { undoRemove(text, undo); onRemoved(); return; }
    flash(text, undo);
    location.href = `/b/${boardId}`;
  }

  // ---- share sheet --------------------------------------------------------------
  function openShare(opts) {
    const state = { what: opts.tackId ? "tack" : "board", access: "respond", exp: "168", label: "" };
    const { scrim } = openSheet();
    const seg = (key, items) => `<div class="seg" style="grid-template-columns:repeat(${items.length},minmax(0,1fr))">${items.map(([v, l]) => `<button data-k="${key}" data-v="${v}" aria-pressed="${state[key] === v}">${l}</button>`).join("")}</div>`;
    const hints = { "24": "Good for a quick look.", "168": "Long enough for a trip or a project week.", "720": "For something people will come back to.", never: "Stays open until you revoke it. It's always listed below." };
    let link = null, links = [];
    const render = () => {
      scrim.innerHTML = `<div class="sheet" role="dialog" aria-label="Share">
        ${sheetHead("Share", "Anyone with the link can open it. No account needed.")}
        ${opts.tackId ? `<div><p class="lbl">What</p>${seg("what", [["board", "Whole board"], ["tack", "Just this tack"]])}</div>` : ""}
        <div><p class="lbl">They can</p>${seg("access", [["view", "View"], ["respond", "View and respond"]])}</div>
        <div><p class="lbl">Link stops working</p>${seg("exp", [["24", "1 day"], ["168", "7 days"], ["720", "30 days"], ["never", "Never"]])}
          <p class="mut" style="margin:6px 0 0;font-size:12.5px">${hints[state.exp]}</p></div>
        <div><label class="lbl" for="shareLabel">Who it's for (optional)</label><input class="field" id="shareLabel" placeholder="Sam" maxlength="60" autocomplete="off" value="${esc(state.label)}"></div>
        ${link ? `<div class="linkbox"><span>${esc(link)}</span><button class="btn" id="copyLink">Copy</button></div>` : `<button class="btn primary" id="makeLink" style="height:42px">Create link</button>`}
        <div class="links"><p class="lbl" style="margin:0">Active links</p>${links.length ? links.map((l) => shareLine(l)).join("") : `<p class="mut" style="font-size:13px;margin:6px 0 0">No links yet.</p>`}</div>
      </div>`;
      scrim.querySelectorAll(".seg button").forEach((b) => (b.onclick = () => { state[b.dataset.k] = b.dataset.v; link = null; render(); }));
      scrim.querySelector("#shareLabel").oninput = (e) => { state.label = e.target.value; };
      const mk = scrim.querySelector("#makeLink");
      if (mk) mk.onclick = async () => {
        try {
          const s = await api("/ui/shares", { method: "POST", body: { board_id: C.boardId, tack_id: state.what === "tack" ? opts.tackId : null, access: state.access, expires_in_hours: state.exp === "never" ? null : Number(state.exp), label: state.label.trim() || null } });
          link = s.url;
          try { await navigator.clipboard.writeText(link); toast("Link copied"); } catch {}
          await loadLinks(); render();
        } catch (e) { toast(e.message); }
      };
      const cp = scrim.querySelector("#copyLink");
      if (cp) cp.onclick = async () => { try { await navigator.clipboard.writeText(link); toast("Link copied"); } catch { toast("Select the link to copy it"); } };
      scrim.querySelectorAll("[data-revoke]").forEach((b) => (b.onclick = async () => { await api(`/ui/shares/${b.dataset.revoke}`, { method: "DELETE" }); toast("Link revoked"); await loadLinks(); render(); }));
    };
    const loadLinks = async () => { try { links = (await api(`/ui/shares?board=${C.boardId}`)).shares; } catch { links = []; } };
    loadLinks().then(render);
    render();
  }

  // ---- cards ---------------------------------------------------------------------
  function preview(t) {
    if (!t.content_url) return "";
    return `<div class="prev"><iframe src="${esc(t.content_url)}" loading="lazy" tabindex="-1" aria-hidden="true" sandbox="allow-scripts" title=""></iframe></div>`;
  }

  function nativeCard(t, interactive) {
    const d = t.data || {};
    const s = t.state || {};
    if (t.kind === "note") return `<div class="native" style="white-space:pre-wrap;line-height:1.5">${esc((d.text || "").slice(0, 400))}</div>`;
    if (t.kind === "checklist") {
      const items = s.items || [];
      const done = items.filter((i) => i.done).length;
      const pct = items.length ? Math.round((done / items.length) * 100) : 0;
      return `<div style="display:flex;flex-direction:column;gap:6px"><div class="foot" style="margin:0"><span>${done} of ${items.length} done</span><span>${pct}%</span></div>
        <div class="bar"><span style="width:${pct}%"></span></div>
        ${items.slice(0, 5).map((i) => `<button class="check${i.done ? " done" : ""}" data-toggle="${esc(i.id)}" ${interactive ? "" : "disabled"}><span class="box"></span><span class="t">${esc(i.text)}</span></button>`).join("")}
        ${items.length > 5 ? `<span class="mut" style="font-size:12px">${items.length - 5} more</span>` : ""}</div>`;
    }
    if (t.kind === "poll") return pollHTML(t, interactive);
    if (t.kind === "link") {
      return `<div class="native">${d.author ? `<div style="font-weight:500">${esc(d.author)}</div>` : ""}${d.text ? `<div style="line-height:1.5">${esc(d.text.slice(0, 280))}</div>` : d.description ? `<div class="mut">${esc(d.description.slice(0, 200))}</div>` : ""}<div class="mut mono" style="font-size:11.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(d.site || hostOf(d.url))}</div></div>`;
    }
    return "";
  }

  function pollHTML(t, interactive) {
    const d = t.data || {};
    const votes = (t.state && t.state.votes) || {};
    const counts = (d.options || []).map((_, i) => Object.values(votes).filter((v) => v === i).length);
    const total = counts.reduce((a, b) => a + b, 0);
    const mine = votes[C.viewer === "You" ? "You" : C.viewer];
    return `<div style="display:flex;flex-direction:column;gap:6px">${(d.options || []).map((o, i) => `<button class="opt${mine === i ? " mine" : ""}" data-vote="${i}" ${interactive ? "" : "disabled"}><span class="fillbar" style="width:${total ? Math.round((counts[i] / total) * 100) : 0}%"></span><span>${esc(o)}</span><span class="mut">${counts[i]}</span></button>`).join("")}<span class="mut" style="font-size:12px">${plural(total, "vote", "votes")}</span></div>`;
  }

  const hostOf = (u) => { try { return new URL(u).host.replace(/^www\./, ""); } catch { return ""; } };

  const canDismiss = (t) => C.owner && t.card?.ask;
  const dismissButton = (t) => canDismiss(t)
    ? `<button class="btn" type="button" data-dismiss="${esc(t.id)}" aria-label="Dismiss question for ${esc(t.title)}">Dismiss</button>` : "";

  async function dismissQuestion(t, refresh, boardId = C.boardId) {
    try {
      await api(`/ui/b/${boardId}/t/${t.id}/dismiss`, { method: "POST", body: { ask: t.card.ask, updated_at: t.updated_at } });
      toast("Question dismissed");
    } catch (e) { toast(e.message); }
    await refresh();
  }

  function bindDismiss(root, tacks, refresh, boardId) {
    root.querySelectorAll("[data-dismiss]").forEach((btn) => {
      const t = tacks.find((x) => x.id === btn.dataset.dismiss);
      btn.onclick = async () => {
        btn.disabled = true;
        await dismissQuestion(t, refresh, boardId);
      };
    });
  }

  function cardHTML(t, canRespond) {
    const status = t.status ? `<div class="status"><span class="dots"><i></i><i></i><i></i></span>${esc(t.status.by)} is ${esc(lowerFirst(t.status.text))}</div>` : "";
    const ask = t.card && t.card.ask;
    const footRight = ask ? `<span class="chip inv">${esc(t.card.ask_label || "Respond")}</span>`
      : t.waiting_responses ? `<span class="chip">${plural(t.waiting_responses, "response", "responses")} waiting</span>`
      : t.expires_at ? `<span>ends ${until(t.expires_at)}</span>` : `<span>${ago(t.updated_at)}</span>`;
    return `<article class="card${ask ? " ask" : ""}" data-href="${tackHref(t.id)}" data-id="${esc(t.id)}" tabindex="0" role="link" aria-label="${esc(t.title)}">
      ${C.owner ? `<button class="btn icon cardmore" data-more aria-label="More for ${esc(t.title)}" aria-haspopup="menu" aria-expanded="false" tabindex="-1">${I.more}</button>` : ""}
      ${freeform(t.kind) ? preview(t) : ""}
      <div><h3>${esc(t.title)}</h3>${ask ? `<p class="sum">${esc(t.card.ask)}</p>` : t.card && t.card.summary ? `<p class="sum">${esc(t.card.summary)}</p>` : ""}</div>
      ${freeform(t.kind) ? "" : nativeCard(t, canRespond)}
      ${status}
      <div class="foot">${kindLabel(t.kind, t.bot)}${dismissButton(t)}${footRight}</div>
    </article>`;
  }

  const lowerFirst = (s) => (s ? s[0].toLowerCase() + s.slice(1) : "");

  function bindCards(root, onAction) {
    root.querySelectorAll(".card[data-href]").forEach((c) => {
      c.addEventListener("click", (e) => { if (e.target.closest("button,a,input")) return; location.href = c.dataset.href; });
      c.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target === c) location.href = c.dataset.href; });
    });
    root.querySelectorAll("[data-toggle]").forEach((b) => (b.onclick = (e) => { e.stopPropagation(); onAction(b.closest("[data-tack]")?.dataset.tack || b.closest(".card").dataset.href.split("/").pop(), { op: "toggle", id: b.dataset.toggle }); }));
    root.querySelectorAll("[data-vote]").forEach((b) => (b.onclick = (e) => { e.stopPropagation(); onAction(b.closest("[data-tack]")?.dataset.tack || b.closest(".card").dataset.href.split("/").pop(), { op: "vote", option: Number(b.dataset.vote) }); }));
    scalePreviews(root);
  }

  const ro = "ResizeObserver" in window ? new ResizeObserver((entries) => {
    for (const e of entries) { const f = e.target.querySelector("iframe"); if (f) f.style.transform = `scale(${e.contentRect.width / 960})`; }
  }) : null;
  function scalePreviews(root) {
    root.querySelectorAll(".prev").forEach((p) => {
      const f = p.querySelector("iframe");
      if (f) f.style.transform = `scale(${p.clientWidth / 960})`;
      if (ro) ro.observe(p);
    });
  }

  // ---- board page ------------------------------------------------------------------
  const wide = () => matchMedia("(min-width: 1101px)").matches;
  // Activity verbs whose object is the tack itself: "You renamed Packing". Others already name theirs.
  const BARE_VERBS = new Set(["renamed", "removed", "archived", "restored", "updated", "changed", "edited", "moved", "responded on", "dismissed the question on", "replied on"]);
  const views = ["cards", "list", "kanban", "table"];
  const capitalize = (s) => s[0].toUpperCase() + s.slice(1);
  const botName = (t) => t.bot || t.created_by;
  const tackStatus = (t) => t.card.ask ? "Needs you" : t.status?.text ||
    (t.waiting_responses ? plural(t.waiting_responses, "response", "responses") + " waiting" : "");

  function listRow(t) {
    const ask = t.card.ask;
    const snippet = ask || tackStatus(t) || t.card.summary;
    return `<article class="card listrow${ask ? " ask" : ""}" data-id="${esc(t.id)}" data-href="${tackHref(t.id)}" tabindex="0" role="link" aria-label="${esc(t.title)}${ask ? " · " + esc(ask) : ""}">
      <span title="${KIND[t.kind][0]}"><svg class="ico" viewBox="0 0 24 24" aria-label="${KIND[t.kind][0]}">${KIND[t.kind][1]}</svg></span>
      <strong title="${esc(t.title)}">${esc(t.title)}</strong>
      <span class="snippet" title="${esc(snippet)}">${esc(snippet)}</span>
      <span class="author" title="${esc(botName(t))}">${esc(botName(t))}</span>
      <span class="updated">${ago(t.updated_at)}</span>
      ${ask ? '<span class="chip inv">Needs you</span>' : ""}${dismissButton(t)}
      ${C.owner ? `<button class="btn ghost icon" data-more aria-haspopup="menu" aria-expanded="false" aria-label="More for ${esc(t.title)}">${I.more}</button>` : ""}
    </article>`;
  }

  function tableHTML(tacks, state) {
    // Keep every tack sortable, including questions pinned above the filters.
    const columns = ["Title", "Section", "Kind", "Bot", "Status", "Updated"];
    const kinds = [...new Set(tacks.map((t) => t.kind))].sort();
    if (!kinds.includes(state.kind)) state.kind = "";
    const rows = tacks.filter((t) => !state.kind || t.kind === state.kind)
      .map((t) => ({ t, cells: [t.title, t.section || "Other", KIND[t.kind][0], botName(t), tackStatus(t), t.updated_at] }));
    const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
    rows.sort((a, b) => {
      const x = a.cells[state.column], y = b.cells[state.column];
      return state.direction * (typeof x === "number" ? x - y : collator.compare(x, y));
    });
    return `<div class="tableview">
      <div class="filters" role="group" aria-label="Filter by kind">${["", ...kinds].map((k) =>
        `<button class="btn" id="filter-${k}" data-filter="${k}" aria-pressed="${state.kind === k}">${k ? KIND[k][0] : "All"}</button>`).join("")}</div>
      <div class="viewscroll" id="tableScroll" tabindex="0" role="region" aria-label="Tacks">
        <table><thead><tr>${columns.map((name, i) => `<th scope="col"${state.column === i ? ` aria-sort="${state.direction > 0 ? "ascending" : "descending"}"` : ""}>
          <button class="btn ghost" id="sort-${i}" data-sort="${i}">${name}${state.column === i ? (state.direction > 0 ? I.up : I.down) : ""}</button></th>`).join("")}</tr></thead>
        <tbody>${rows.map(({ t, cells }) => `<tr>
          <th scope="row"><a id="row-${esc(t.id)}" href="${tackHref(t.id)}">${esc(t.title)}</a></th>
          <td>${esc(cells[1])}</td><td>${kindLabel(t.kind)}</td><td>${esc(cells[3])}</td>
          <td>${t.card.ask ? '<span class="chip inv">Needs you</span>' : esc(cells[4] || "—")}</td>
          <td>${ago(t.updated_at)}</td></tr>`).join("")}</tbody></table>
      </div></div>`;
  }

  async function boardPage() {
    let selectedView;
    const table = { column: 5, direction: -1, kind: "" };
    let snap, side = "", waiting = [], activityOpen = wide() && (() => { try { const v = localStorage.getItem("tack:activity"); if (v) return v === "1"; } catch {} return true; })();
    let drag = null, stale = false; // a card being dragged, and whether the board changed meanwhile
    const load = async () => {
      let next;
      try { next = await Promise.all([api(`/ui/b/${C.boardId}`), C.owner ? api("/ui/home").catch(() => null) : null]); }
      catch (e) { app.innerHTML = `<div class="signin"><div>${I.pin}<h1>Board not found</h1><p>${esc(e.message)}</p></div></div>`; return; }
      [snap] = next;
      side = sidebar(C.boardId, next[1]);
      waiting = next[1] ? next[1].waiting : [];
      // Redrawing mid-drag would drop the card out from under the pointer, so it waits for the drop.
      if (drag) { stale = true; return; }
      render();
    };
    const act = async (tackId, action) => {
      try { await api(`/ui/b/${C.boardId}/t/${tackId}/action`, { method: "POST", body: action }); await load(); }
      catch (e) { toast(e.message); }
    };
    const render = () => {
      const b = snap.board;
      document.title = b.title + " · Tack";
      const canRespond = snap.me.can_respond;
      const asks = snap.tacks.filter((t) => t.card && t.card.ask);
      const rest = snap.tacks.filter((t) => !(t.card && t.card.ask));
      const sections = b.sections || [];
      const view = selectedView || b.default_view;
      const compact = view === "list" || view === "table";
      const items = (list) => `<div class="grid${compact ? " rows" : ""}">${list.map((t) => compact ? listRow(t) : cardHTML(t, canRespond)).join("")}</div>`;
      const unsectioned = rest.filter((t) => !t.section);
      // The owner sees empty sections, to fill or tidy them. "Other" (name null) appears empty only while a card is dragged.
      const block = (title, list, name) => {
        if (!list.length && !(C.owner && (name !== null || sections.length))) return "";
        const more = C.owner && name !== null ? `<button class="btn ghost icon secmore" data-secmore="${esc(name)}" aria-label="More for ${esc(title)}" aria-haspopup="menu" aria-expanded="false">${I.more}</button>` : "";
        const asking = name === null ? 0 : asks.filter((t) => t.section === name).length;
        return `<section class="sec${list.length || name !== null ? "" : " dragonly"}" aria-label="${esc(title)}"${C.owner ? ` data-section="${esc(name ?? "")}"` : ""}>
          <div class="sechead"><h2>${esc(title)}${list.length ? ` <span>${list.length}</span>` : ""}</h2>${more}</div>
          ${list.length ? items(list) : `<div class="dropzone">${asking ? `${plural(asking, "tack", "tacks")} under Needs you` : "No tacks here yet"}</div>`}</section>`;
      };
      const working = snap.presence && snap.presence.agent;
      const groups = view === "table" ? "" : sections.map((s) => block(s, rest.filter((t) => t.section === s), s)).join("") +
        block(sections.length ? "Other" : "Tacks", unsectioned, null);
      const scroll = app.querySelector(".viewscroll")?.scrollLeft || 0;
      const keep = focusKey(document.activeElement);
      app.innerHTML = `<div class="app">${side}<div class="main">
        <header class="top">
          <div class="crumb">${C.owner ? `<a href="/">Boards</a><span aria-hidden="true">/</span>` : `${I.pin}`}<b>${esc(b.title)}</b></div>
          <div class="who">${presenceHTML(snap.presence)}</div>
          <button class="btn" id="actBtn" aria-pressed="${activityOpen}">${I.pulse}<span>Activity</span></button>
        ${C.owner ? `<button class="btn primary" id="shareBtn">Share</button>` : ""}
        </header>
        <div class="boardwrap">
          <div class="boardbody">
            ${keyBanner(waiting)}
            <div class="bhead"><div class="titlerow"><h1>${esc(b.title)}</h1>${C.owner ? `<button class="btn ghost icon" id="editBoard" aria-label="Edit board" title="Edit board">${I.pencil}</button><button class="btn ghost icon" id="deleteBoard" aria-label="Delete board" title="Delete board">${I.trash}</button>` : ""}</div>${b.description ? `<p>${esc(b.description)}</p>` : ""}
              ${working ? `<div class="status" style="margin-top:10px"><span class="dots"><i></i><i></i><i></i></span>${esc(working.name)} is working on this board</div>` : ""}</div>
            <div class="viewbar">
              <div class="views" role="group" aria-label="Board view">${views.map((v) =>
                `<button class="btn" id="view-${v}" data-view="${v}" aria-pressed="${v === view}">${capitalize(v)}</button>`).join("")}</div>
              ${C.owner ? view === b.default_view ? '<span class="mut">Default view</span>' : '<button class="btn ghost" id="setDefault">Set as default</button>' : ""}
            </div>
            ${asks.length ? `<section class="sec" aria-label="Needs you"><div class="sechead"><h2>Needs you <span>${asks.length}</span></h2></div>${items(asks)}</section>` : ""}
            ${view === "table" ? (snap.tacks.length ? tableHTML(snap.tacks, table) : "")
              : view === "kanban" && groups ? `<div class="kanban viewscroll" id="kanbanScroll" role="region" tabindex="0" aria-label="Board columns">${groups}</div>` : groups}
            ${snap.tacks.length || (view !== "table" && C.owner && sections.length) ? "" : `<div class="empty">${I.pin}<h2>Nothing tacked here yet</h2><p>Ask your agent to tack something to “${esc(b.title)}”.</p></div>`}
            ${C.owner && view !== "table" ? `<div><button class="btn ghost addsec" id="addSection">${I.plus}Add section</button></div>` : ""}
          </div>
          <aside class="activity${activityOpen ? " open" : ""}" aria-label="Activity" ${activityOpen ? "" : ""}>
            <div style="display:flex;justify-content:space-between;align-items:center"><h2>Activity</h2><button class="btn ghost icon" id="closeAct" aria-label="Close activity">✕</button></div>
            ${snap.activity.map((a) => `<div class="ev"><span class="av" style="box-shadow:none">${esc(initial(a.actor))}</span><div><div><b style="font-weight:500">${esc(a.actor)}</b> ${activityText(a)}</div><div class="when">${ago(a.created_at)}</div></div></div>`).join("") || `<p class="mut" style="font-size:13px">Nothing yet.</p>`}
          </aside>
        </div></div></div>`;
      const scroller = app.querySelector(".viewscroll");
      if (scroller) scroller.scrollLeft = scroll;
      app.querySelectorAll("[data-view]").forEach((btn) => btn.onclick = () => {
        selectedView = btn.dataset.view;
        if (scroller) scroller.scrollLeft = 0;
        render();
      });
      const save = document.getElementById("setDefault");
      if (save) save.onclick = async () => {
        document.getElementById("view-" + view).focus();
        save.disabled = true;
        try {
          await api(`/ui/b/${b.id}`, { method: "PATCH", body: { default_view: view } });
          toast(capitalize(view) + " is now the default");
          await load();
        } catch (e) { save.disabled = false; toast(e.message); }
      };
      app.querySelectorAll("[data-filter]").forEach((btn) => btn.onclick = () => {
        table.kind = btn.dataset.filter;
        render();
      });
      app.querySelectorAll("[data-sort]").forEach((btn) => btn.onclick = () => {
        const column = Number(btn.dataset.sort);
        table.direction = column === table.column ? -table.direction : 1;
        table.column = column;
        render();
      });
      const refocus = keep && app.querySelector(keep);
      if (refocus) refocus.focus({ preventScroll: true });
      bindSidebar();
      bindKeyButtons(app, waiting, load);
      bindCards(app, act);
      bindDismiss(app, asks, load);
      app.querySelectorAll("[data-more]").forEach((btn) => (btn.onclick = (e) => {
        e.stopPropagation();
        const t = snap.tacks.find((x) => x.id === btn.closest(".card").dataset.id);
        if (t) openMenu(btn, tackMenu(C.boardId, t, { contentUrl: t.content_url, onChange: (_res, text) => { if (text) toast(text); load(); }, onRemoved: load }));
      }));
      const ab = document.getElementById("actBtn");
      // Below 1101px the rail is an overlay, opened for a moment, so only wide screens remember it.
      const keepAct = () => { if (wide()) try { localStorage.setItem("tack:activity", activityOpen ? "1" : "0"); } catch {} };
      ab.onclick = () => { activityOpen = !activityOpen; keepAct(); render(); };
      document.getElementById("closeAct").onclick = () => { activityOpen = false; keepAct(); render(); };
      const db = document.getElementById("deleteBoard");
      if (db) db.onclick = async () => {
        if (!db.dataset.sure) {
          db.dataset.sure = "1"; db.classList.remove("icon"); db.classList.add("danger");
          db.textContent = snap.tacks.length ? `Delete "${b.title}" and its ${plural(snap.tacks.length, "tack", "tacks")}? Press again` : `Delete "${b.title}"? Press again`;
          setTimeout(() => { if (document.body.contains(db)) render(); }, 5000);
          return;
        }
        try { await api(`/ui/b/${C.boardId}`, { method: "DELETE" }); location.href = "/"; } catch (e) { toast(e.message); }
      };
      const eb = document.getElementById("editBoard");
      if (eb) eb.onclick = () => boardSheet(b, load);
      const sb = document.getElementById("shareBtn");
      if (sb) sb.onclick = () => openShare({});
      const as = document.getElementById("addSection");
      if (as) as.onclick = () => sectionSheet(b, null, (name) => load().then(() => focusSection(name)));
      app.querySelectorAll("[data-secmore]").forEach((btn) => (btn.onclick = () => {
        const name = btn.dataset.secmore, i = sections.indexOf(name);
        openMenu(btn, [
          { label: "Rename", icon: I.pencil, run: () => sectionSheet(b, name, (to) => load().then(() => focusSection(to))) },
          ...(i > 0 ? [{ label: view === "kanban" ? "Move left" : "Move up", icon: I.up, run: () => moveSection(name, -1) }] : []),
          ...(i < sections.length - 1 ? [{ label: view === "kanban" ? "Move right" : "Move down", icon: I.down, run: () => moveSection(name, 1) }] : []),
          { label: "Delete", icon: I.trash, danger: true, run: () => deleteSection(name) },
        ], { align: "start" });
      }));
    };
    // A redraw (often a live update) puts keyboard focus back on the same control.
    const focusKey = (el) => {
      if (!el || !app.contains(el)) return null;
      if (el.dataset.dismiss) return `[data-dismiss="${CSS.escape(el.dataset.dismiss)}"]`;
      if (el.hasAttribute("data-more")) return `[data-id="${CSS.escape(el.closest(".card").dataset.id)}"] [data-more]`;
      if (el.dataset.secmore !== undefined) return `[data-secmore="${CSS.escape(el.dataset.secmore)}"]`;
      if (el.matches(".card[data-id]")) return `.card[data-id="${CSS.escape(el.dataset.id)}"]`;
      return el.id ? `#${CSS.escape(el.id)}` : null;
    };
    // After a section changes, keyboard focus stays with it.
    const focusSection = (name) => { const el = app.querySelector(`[data-secmore="${CSS.escape(name)}"]`); if (el) el.focus(); };
    const moveSection = async (name, by) => {
      const list = snap.board.sections.filter((s) => s !== name);
      list.splice(snap.board.sections.indexOf(name) + by, 0, name);
      try { await api(`/ui/b/${C.boardId}`, { method: "PATCH", body: { sections: list } }); await load(); focusSection(name); }
      catch (e) { toast(e.message); }
    };
    // Its tacks stay on the board, in no section. Undo puts the section back where it was, with them in it.
    const deleteSection = async (name) => {
      const others = snap.board.sections.length > 1, had = snap.tacks.some((t) => t.section === name);
      let gone;
      try { gone = ((await api(`/ui/b/${C.boardId}`, { method: "PATCH", body: { delete_sections: [name] } })).deleted_sections || [])[0]; }
      catch (e) { toast(e.message); return; }
      await load();
      if (!gone) return;
      toast(`Deleted “${name}”${had && others ? ". Its tacks are in Other" : ""}`, { label: "Undo", run: async () => {
        try { await api(`/ui/b/${C.boardId}/restore`, { method: "POST", body: gone }); toast("Brought back"); await load(); focusSection(name); }
        catch (e) { toast(e.message); }
      } });
    };
    // "Grok tacked a page · Itinerary", "You moved Packing to Plan", "You checked off Passport · Packing".
    const activityText = (a) => {
      if (a.verb.startsWith("tacked")) return esc(a.verb) + (a.detail ? " · " + esc(a.detail) : "");
      const moved = a.verb.startsWith("moved") && a.detail ? " " + esc(a.detail) : "";
      if (BARE_VERBS.has(a.verb)) return esc(a.verb) + " " + esc(a.tack_title || "a tack") + moved;
      return esc(a.verb) + (a.tack_title ? " · " + esc(a.tack_title) : "") + moved;
    };
    // ---- dragging a card to a new place (owner, mouse or pen; phones and keyboards use Move) ----
    // The card stays put, faded, while a label follows the pointer and a line marks where it will land.
    const dropAt = () => {
      const sec = document.elementFromPoint(drag.x, drag.y)?.closest(".sec[data-section]");
      if (!sec) return null;
      const cards = [...sec.querySelectorAll(".card")], grid = sec.querySelector(".grid");
      const oneColumn = !!grid && getComputedStyle(grid).gridTemplateColumns.split(" ").length === 1;
      // Reading order: the first card the pointer is above, or before the middle of, comes next.
      const next = cards.find((c) => {
        const r = c.getBoundingClientRect();
        return oneColumn ? drag.y < r.top + r.height / 2 : drag.y < r.top || (drag.y <= r.bottom && drag.x < r.left + r.width / 2);
      }) || null;
      const i = next ? cards.indexOf(next) : cards.length, self = cards.indexOf(drag.card);
      if (self >= 0 && (i === self || i === self + 1)) return null;
      return { sec, cards, next, oneColumn, section: sec.dataset.section || null, before: next ? next.dataset.id : null };
    };
    const track = () => {
      drag.ghost.style.transform = `translate(${drag.x + 14}px, ${drag.y + 12}px)`;
      const to = (drag.to = dropAt());
      app.querySelectorAll(".dropzone.over").forEach((z) => z.classList.remove("over"));
      drag.line.hidden = !to || !to.cards.length;
      if (!to) return;
      if (!to.cards.length) { to.sec.querySelector(".dropzone").classList.add("over"); return; }
      const ref = (to.next || to.cards[to.cards.length - 1]).getBoundingClientRect(), gap = 7;
      drag.line.className = "dropline" + (to.oneColumn ? " across" : "");
      Object.assign(drag.line.style, to.oneColumn
        ? { left: `${ref.left}px`, width: `${ref.width}px`, height: "", top: `${(to.next ? ref.top - gap : ref.bottom + gap) - 1.5}px` }
        : { top: `${ref.top}px`, height: `${ref.height}px`, width: "", left: `${(to.next ? ref.left - gap : ref.right + gap) - 1.5}px` });
    };
    // Scroll the page vertically and Kanban horizontally when dragging near an edge.
    const scrollLoop = () => {
      const edge = 80, y = drag.y, v = y < edge ? -(edge - y) / 4 : y > innerHeight - edge ? (y - innerHeight + edge) / 4 : 0;
      const lanes = app.querySelector(".kanban");
      if (lanes) {
        const { left, right } = lanes.getBoundingClientRect();
        const dx = drag.x < left + edge ? drag.x - left - edge : drag.x > right - edge ? drag.x - right + edge : 0;
        if (dx) { lanes.scrollLeft += Math.sign(dx) * Math.min(16, Math.abs(dx) / 4); track(); }
      }
      if (v) { scrollBy(0, v); track(); }
      drag.raf = requestAnimationFrame(scrollLoop);
    };
    const endDrag = async (drop) => {
      const d = drag;
      drag = null;
      cancelAnimationFrame(d.raf);
      d.ghost.remove(); d.line.remove(); d.card.classList.remove("dragging");
      document.body.classList.remove("is-dragging");
      app.querySelectorAll(".dropzone.over").forEach((z) => z.classList.remove("over"));
      removeEventListener("keydown", d.onKey, true);
      // The click that ends a drag mustn't open the tack.
      const eat = (e) => { e.stopPropagation(); e.preventDefault(); };
      addEventListener("click", eat, true);
      setTimeout(() => removeEventListener("click", eat, true));
      const to = drop && d.to;
      if (!to) { if (stale) { stale = false; render(); } return; }
      const grid = to.sec.querySelector(".grid");
      if (grid) grid.insertBefore(d.card, to.next);
      try {
        await api(`/ui/b/${C.boardId}/t/${d.id}/move`, { method: "POST", body: { section: to.section, before: to.before } });
        if (to.section !== d.from) toast(to.section ? `Moved to ${to.section}` : "Moved out of its section");
      } catch (e) { toast(e.message); }
      stale = false;
      await load();
    };
    app.addEventListener("pointerdown", (e) => {
      const card = C.owner && e.pointerType !== "touch" && e.button === 0 && e.target.closest(".sec[data-section] .card");
      if (!card || drag || e.target.closest("button,a,input,select,textarea")) return;
      const x0 = e.clientX, y0 = e.clientY;
      const move = (ev) => {
        if (!drag) {
          if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
          const t = snap.tacks.find((x) => x.id === card.dataset.id);
          const ghost = Object.assign(document.createElement("div"), { className: "dragghost", textContent: t ? t.title : "" });
          const line = Object.assign(document.createElement("div"), { className: "dropline", hidden: true });
          const onKey = (k) => { if (k.key === "Escape") { k.preventDefault(); k.stopPropagation(); stop(); endDrag(false); } };
          document.body.append(ghost, line);
          drag = { card, id: card.dataset.id, from: card.closest(".sec").dataset.section || null, ghost, line, onKey, x: ev.clientX, y: ev.clientY, to: null, raf: 0 };
          card.classList.add("dragging");
          document.body.classList.add("is-dragging");
          getSelection().removeAllRanges();
          addEventListener("keydown", onKey, true);
          scrollLoop();
        }
        drag.x = ev.clientX; drag.y = ev.clientY;
        track();
      };
      const stop = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); removeEventListener("pointercancel", cancel); };
      const up = () => { stop(); if (drag) endDrag(true); };
      const cancel = () => { stop(); if (drag) endDrag(false); };
      addEventListener("pointermove", move); addEventListener("pointerup", up); addEventListener("pointercancel", cancel);
    });

    await load();
    const refresh = debounce(load, 250);
    live((m) => {
      if (m.t === "gone") { app.innerHTML = `<div class="signin"><div>${I.pin}<h1>This board was deleted</h1></div></div>`; return; }
      if (m.t === "presence" && snap) { snap.presence = m.presence; const w = document.querySelector(".who"); if (w) w.innerHTML = presenceHTML(m.presence); return; }
      if (m.t === "changed" || m.t === "state") refresh();
    });
  }

  // ---- tack page ---------------------------------------------------------------------
  async function tackPage() {
    let cur, version = null, tab = "responses", frame = null, side = C.singleTack ? "" : "";
    const narrow = matchMedia("(max-width: 960px)");
    const hasDetails = (t) => !["note", "link"].includes(t.kind) || cur.responses.length || t.card?.ask;
    // Only the desktop sidebar remembers its state.
    let panelOpen = false;
    try { panelOpen = localStorage.getItem("tack:details") === "1"; } catch {}
    const load = async () => {
      try { cur = await api(`/ui/b/${C.boardId}/t/${C.tackId}`); }
      catch (e) { app.innerHTML = `<div class="signin"><div>${I.pin}<h1>Tack not found</h1><p>${esc(e.message)}</p>${C.singleTack ? "" : `<p><a class="btn" href="${boardHref()}">Back to the board</a></p>`}</div></div>`; return false; }
      return true;
    };
    const render = (full) => {
      const t = cur.tack;
      document.title = t.title + " · Tack";
      const canRespond = cur.me.can_respond;
      const header = `<header class="top tacktop">
        ${C.singleTack ? `<div class="crumb">${I.pin}<b>${esc(t.title)}</b></div>` : `<a class="btn ghost back" href="${boardHref()}" aria-label="Back to ${esc(cur.board.title)}">${I.back}<span>${esc(cur.board.title)}</span></a>
        <div class="crumb title"><b>${esc(t.title)}</b>${t.version > 1 ? `<span class="mono mut" style="font-size:11.5px;background:var(--soft);padding:2px 6px;border-radius:6px">v${t.version}</span>` : ""}</div>
        <div class="pager mut">
          <a class="btn icon ghost" ${cur.prev ? `href="${tackHref(cur.prev)}"` : 'aria-disabled="true" style="opacity:.35;pointer-events:none"'} aria-label="Previous tack">${I.back}</a>
          <span>${cur.position} of ${cur.count}</span>
          <a class="btn icon ghost" ${cur.next ? `href="${tackHref(cur.next)}"` : 'aria-disabled="true" style="opacity:.35;pointer-events:none"'} aria-label="Next tack">${I.next}</a></div>`}
        <div class="who">${presenceHTML(cur.presence)}</div>
        ${C.owner ? `<button class="btn ghost icon" id="moreBtn" aria-label="More" aria-haspopup="menu" aria-expanded="false" title="More">${I.more}</button>`
          : cur.content_url ? `<a class="btn ghost icon" href="${esc(cur.content_url)}" target="_blank" rel="noopener" aria-label="Open on its own">${I.open}</a>` : ""}
        ${C.owner ? `<button class="btn primary" id="shareBtn">Share</button>`
          : narrow.matches && hasDetails(t) ? `<button class="btn" id="detailsBtn" aria-haspopup="dialog">Details</button>` : ""}
      </header>`;
      if (full || !frame) {
        app.innerHTML = `<div class="app"><div class="main">${header}<div class="tackwrap"><div class="stage" id="stage"></div><aside class="panel" id="panel" aria-label="Details">
          <div class="panelactions">
            <button class="btn" type="button" id="panelToggle" aria-controls="panelBody"></button>
            <div id="dismissAsk"></div>
          </div>
          <div class="panelbody" id="panelBody" hidden></div>
        </aside></div></div></div>`;
        renderStage(canRespond);
      } else {
        app.querySelector(".top").outerHTML = header;
      }
      renderPanel();
      const mb = document.getElementById("moreBtn");
      const details = document.getElementById("detailsBtn");
      if (details) details.onclick = showDetails;
      if (mb) mb.onclick = () => {
        const items = tackMenu(C.boardId, t, {
          contentUrl: cur.content_url,
          onChange: (res, text) => {
            if (res.board_id !== C.boardId) { flash(text); location.href = `/b/${res.board_id}/t/${t.id}`; return; }
            if (text) toast(text);
            refresh();
          },
        });
        if (narrow.matches && hasDetails(t)) {
          if (canDismiss(t)) items.unshift({ label: "Dismiss question", icon: I.x, run: async () => {
            await dismissQuestion(t, refresh);
            document.getElementById("moreBtn")?.focus();
          } });
          items.unshift({ label: `Show details · ${plural(cur.responses.length, "response", "responses")}`, icon: I.pulse, run: showDetails });
        }
        openMenu(mb, items);
      };
      const sb = document.getElementById("shareBtn");
      if (sb) sb.onclick = () => openShare({ tackId: C.tackId });
    };
    const renderStage = (canRespond) => {
      const stage = document.getElementById("stage");
      const t = cur.tack;
      if (cur.content_url) {
        version = t.version;
        stage.innerHTML = `<iframe id="frame" src="${esc(cur.content_url)}" title="${esc(t.title)}" sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads allow-presentation" allow="fullscreen; clipboard-write; autoplay"></iframe>`;
        frame = document.getElementById("frame");
      } else {
        frame = "native";
        version = t.version;
        stage.innerHTML = `<div class="nativewrap"><div class="nativecard" data-tack="${t.id}"><h1>${esc(t.kind === "poll" ? (t.data || {}).question : t.title)}</h1>${nativeFull(t, canRespond)}</div></div>`;
        bindNative(stage);
      }
    };
    const nativeFull = (t, canRespond) => {
      const d = t.data || {};
      if (t.kind === "note") return `<div style="white-space:pre-wrap;font-size:15.5px;line-height:1.6">${esc(d.text)}</div>`;
      if (t.kind === "checklist") {
        const items = (t.state && t.state.items) || [];
        return `${items.map((i) => `<button class="check${i.done ? " done" : ""}" data-toggle="${esc(i.id)}" ${canRespond ? "" : "disabled"} style="font-size:15px;min-height:44px"><span class="box"></span><span class="t">${esc(i.text)}</span>${i.done && i.by ? `<span class="mut" style="margin-left:auto;font-size:12px">${esc(i.by)}</span>` : ""}</button>`).join("")}
          ${canRespond ? `<form id="addItem" style="display:flex;gap:8px;margin-top:6px"><input class="field" name="text" placeholder="Add an item" aria-label="Add an item" maxlength="200" autocomplete="off" style="flex:1;width:auto"><button class="btn primary" style="height:44px">Add</button></form>` : ""}`;
      }
      if (t.kind === "poll") return pollHTML(t, canRespond);
      if (t.kind === "link") return `${d.author ? `<div style="font-weight:600">${esc(d.author)}</div>` : ""}${d.text ? `<p style="font-size:16px;line-height:1.55;margin:0">${esc(d.text)}</p>` : ""}${d.title && !d.text ? `<p style="font-size:16px;margin:0">${esc(d.title)}</p>` : ""}${d.description ? `<p class="mut" style="margin:0">${esc(d.description)}</p>` : ""}<a class="btn primary" href="${esc(d.url)}" target="_blank" rel="noopener noreferrer" style="align-self:flex-start;height:42px">Open ${esc(d.site || hostOf(d.url))} ${I.open}</a>`;
      return "";
    };
    const bindNative = (root) => {
      const act = async (action) => { try { await api(`/ui/b/${C.boardId}/t/${C.tackId}/action`, { method: "POST", body: action }); await refresh(); } catch (e) { toast(e.message); } };
      root.querySelectorAll("[data-toggle]").forEach((b) => (b.onclick = () => act({ op: "toggle", id: b.dataset.toggle })));
      root.querySelectorAll("[data-vote]").forEach((b) => (b.onclick = () => act({ op: "vote", option: Number(b.dataset.vote) }).then(() => toast("Vote sent"))));
      const f = root.querySelector("#addItem");
      if (f) f.onsubmit = (e) => { e.preventDefault(); const v = f.text.value.trim(); if (v) act({ op: "add", text: v }); };
    };
    const dialog = document.createElement("dialog");
    dialog.className = "sheet details";
    dialog.setAttribute("aria-label", "Details");
    dialog.setAttribute("closedby", "any");
    dialog.innerHTML = `${sheetHead("Details")}<div class="panelbody"></div>`;
    dialog.querySelector("[data-close]").onclick = () => dialog.close();
    dialog.onclose = () => {
      dialog.remove();
      document.getElementById(C.owner ? "moreBtn" : "detailsBtn")?.focus({ preventScroll: true });
    };
    function showDetails() {
      document.body.appendChild(dialog);
      renderDetails(dialog.querySelector(".panelbody"));
      dialog.showModal();
    }
    const renderPanel = () => {
      const panel = document.getElementById("panel");
      if (!panel) return;
      const t = cur.tack;
      panel.hidden = narrow.matches || !hasDetails(t);
      if (dialog.open) {
        if (!narrow.matches || !hasDetails(t)) dialog.close();
        else renderDetails(dialog.querySelector(".panelbody"));
      }
      if (panel.hidden) return;
      const dismiss = panel.querySelector("#dismissAsk");
      dismiss.innerHTML = dismissButton(t);
      dismiss.hidden = !dismiss.firstChild;
      bindDismiss(dismiss, [t], refresh);
      const toggle = panel.querySelector("#panelToggle");
      const content = panel.querySelector("#panelBody");
      const count = cur.responses.length;
      panel.classList.toggle("collapsed", !panelOpen);
      toggle.setAttribute("aria-expanded", String(panelOpen));
      toggle.innerHTML = panelOpen ? "Hide details" : `Show details <span class="mut">· ${plural(count, "response", "responses")}</span>`;
      toggle.onclick = () => {
        panelOpen = !panelOpen;
        try { localStorage.setItem("tack:details", panelOpen ? "1" : "0"); } catch {}
        renderPanel();
      };
      content.hidden = !panelOpen;
      if (panelOpen) renderDetails(content);
    };
    function renderDetails(content) {
      const t = cur.tack;
      const focusedTab = document.activeElement?.dataset.tab;
      const tabs = [["responses", "Responses"], ...(t.versions ? [["versions", "Versions"]] : [])];
      let body = "";
      if (tab === "responses") {
        body = cur.responses.length ? cur.responses.map(responseHTML).join("") : `<p class="mut" style="font-size:13px;margin:0">${cur.me.can_respond ? `When you press a button or send something on this tack, it shows up here, along with whether ${yourAgent} got it and what it did.` : "Nothing sent yet."}</p>`;
        if (C.owner && cur.responses.some((r) => !r.picked_up_at)) body += `<button class="btn" id="remind" style="align-self:flex-start">Remind your agent</button>`;
      } else {
        body = (t.versions || []).map((v) => `<div class="ver${v.version === t.version ? " on" : ""}"><span>v${v.version}${v.note ? " · " + esc(v.note) : ""}</span><span class="mut">${ago(v.created_at)}</span></div>`).join("");
      }
      content.innerHTML = `<div class="tabs" role="tablist">${tabs.map(([k, l]) => `<button class="tab" role="tab" data-tab="${k}" aria-selected="${tab === k}">${l}</button>`).join("")}</div>
        ${t.card && t.card.ask ? `<div class="native"><b style="font-weight:500">${esc(t.card.ask)}</b></div>` : ""}
        <div style="display:flex;flex-direction:column;gap:6px">${body}</div>`;
      content.querySelectorAll("[data-tab]").forEach((b) => {
        b.onclick = () => { tab = b.dataset.tab; renderDetails(content); };
        if (b.dataset.tab === focusedTab) b.focus({ preventScroll: true });
      });
      const rm = content.querySelector("#remind");
      if (rm) rm.onclick = async () => { await api(`/ui/b/${C.boardId}/remind`, { method: "POST" }); toast("Your agent will be reminded"); };
    }
    const describe = (r) => {
      const d = r.data;
      if (d && typeof d === "object") {
        const v = d.label ?? d.choice ?? d.option ?? d.text ?? d.comment ?? d.value;
        if (v !== undefined && typeof v !== "object") return `${esc(r.type)}: ${esc(String(v))}`;
        const keys = Object.keys(d);
        if (keys.length) return `${esc(r.type)} · ${esc(keys.slice(0, 3).map((k) => k + " " + JSON.stringify(d[k])).join(", ").slice(0, 120))}`;
      }
      return esc(r.type);
    };
    const responseHTML = (r) => {
      const steps = [`<div class="step"><span class="dot">${I.check}</span><div><b style="font-weight:500">${esc(person(r.from))} ${r.type === "ask_dismissed" && r.data?.ask ? `dismissed “${esc(r.data.ask)}”` : `sent ${describe(r)}`}</b><div class="mut" style="font-size:12px">${ago(r.created_at)}</div></div></div>`];
      if (r.picked_up_at) {
        steps.push(`<div class="step"><span class="dot">${I.check}</span><div><b style="font-weight:500">${esc(r.picked_up_by || cap(yourAgent))} got it</b><div class="mut" style="font-size:12px">${ago(r.picked_up_at)}${r.delivery_note === "webhook" ? " · woken by webhook" : ""}</div></div></div>`);
      } else {
        const notes = {
          waiting: ["wait", `Waking ${yourAgent}`, true], sending: ["wait", `Waking ${yourAgent}`, true],
          webhook: ["wait", `${cap(yourAgent)} was woken. Waiting for it to read this`, true],
          checkin: ["wait", `Waiting for ${yourAgent} to check in`, false],
          manual: ["wait", C.owner ? "Tell your agent to check Tack" : "Waiting for the agent", false],
          retrying: ["bad", `Couldn't reach ${yourAgent} yet. Trying again`, false],
          failed: ["bad", `Couldn't reach ${yourAgent}`, false],
        };
        const [cls, text, dots] = notes[r.delivery_note] || notes.checkin;
        steps.push(`<div class="step"><span class="dot ${cls}"></span><div class="mut">${dots ? '<span class="dots" style="margin-right:6px"><i></i><i></i><i></i></span>' : ""}${text}</div></div>`);
      }
      if (r.reply) steps.push(`<div class="step"><span class="dot">${I.check}</span><div><b style="font-weight:500">${esc(r.picked_up_by || cap(yourAgent))} replied</b><div class="reply">${esc(r.reply)}</div></div></div>`);
      return `<div class="resp">${steps.join("")}</div>`;
    };

    // The bridge between the sandboxed tack and Tack.
    window.addEventListener("message", async (e) => {
      if (!frame || frame === "native" || e.source !== frame.contentWindow) return;
      const m = e.data;
      if (!m || m.__tack !== 1) return;
      const post = (msg) => frame.contentWindow && frame.contentWindow.postMessage({ __tack: 1, ...msg }, "*");
      if (m.op === "hello") {
        let state = {};
        try { state = (await api(`/ui/b/${C.boardId}/t/${C.tackId}/state`)).state; } catch {}
        post({ event: "init", viewer: C.viewer, interactive: cur.me.can_respond, tack: { id: cur.tack.id, title: cur.tack.title, version: cur.tack.version }, state });
        return;
      }
      const reply = (result, error) => post({ reply: m.id, result, error });
      try {
        if (m.op === "send") {
          if (!cur.me.can_respond) throw new Error("This link is view-only");
          await api(`/ui/b/${C.boardId}/t/${C.tackId}/respond`, { method: "POST", body: { type: m.args.type, data: m.args.data } });
          reply(true);
          tab = "responses";
          refresh();
        } else if (m.op === "state.get") {
          reply((await api(`/ui/b/${C.boardId}/t/${C.tackId}/state`)).state);
        } else if (m.op === "state.set") {
          if (!cur.me.can_respond) throw new Error("This link is view-only");
          reply((await api(`/ui/b/${C.boardId}/t/${C.tackId}/state`, { method: "PUT", body: m.args.patch || {} })).state);
        } else if (m.op === "toast") { toast(m.args.text); reply(true); }
        else reply(null, "Unknown request");
      } catch (err) { reply(null, err.message); }
    });

    const refresh = async () => {
      const before = version;
      if (!(await load())) return;
      if (cur.tack.version !== before) {
        if (frame && frame !== "native" && cur.content_url) {
          version = cur.tack.version;
          frame.src = cur.content_url;
          toast("Updated to v" + version);
          render(false);
        } else render(true);
      } else if (frame === "native") render(true);
      else render(false);
    };
    if (!(await load())) return;
    render(true);
    narrow.addEventListener("change", () => {
      if (closeMenu?.btn.id === "moreBtn") closeMenu();
      render(false);
    });
    const debounced = debounce(refresh, 200);
    live((m) => {
      if (m.t === "gone") { app.innerHTML = `<div class="signin"><div>${I.pin}<h1>This board was deleted</h1></div></div>`; return; }
      if (m.t === "presence") { cur.presence = m.presence; const w = document.querySelector(".who"); if (w) w.innerHTML = presenceHTML(m.presence); return; }
      if (m.t === "state" && m.tack_id === C.tackId && frame && frame !== "native") { frame.contentWindow.postMessage({ __tack: 1, event: "state", state: m.state }, "*"); return; }
      if (m.t === "changed" && (!m.tack_id || m.tack_id === C.tackId)) debounced();
    });
  }

  // ---- home ------------------------------------------------------------------------------
  const boardTints = ["sage", "blue", "sand", "clay", "taupe", "lavender", "teal"];
  function boardTint(b) {
    let hash = 0;
    for (const ch of b.id) hash = (31 * hash + ch.charCodeAt(0)) >>> 0;
    return `var(--board-${boardTints[hash % boardTints.length]})`;
  }
  const boardBadge = (b) => b.needs_you ? `<span class="chip inv">${b.needs_you}<span class="sr"> need you</span></span>` : "";
  const boardMark = (b) => `<span class="board-mark" style="background:${boardTint(b)}" aria-hidden="true"></span>`;
  function initials(b) {
    const [first, second = ""] = b.title.trim().split(/\s+/, 2);
    const suffix = /^\d{2}$/.test(second) ? second : Array.from(second)[0];
    return esc([Array.from(first)[0], suffix].join("").toUpperCase());
  }

  function needsSheet(boards, refresh) {
    const { scrim, close } = openSheet();
    scrim.innerHTML = `<div class="sheet needs-sheet" role="dialog" aria-label="Needs you">
      ${sheetHead("Needs you")}
      ${boards.map((b) => `<section><a href="/b/${b.id}">${boardMark(b)}${esc(b.title)}${I.next}</a>
        <div class="questions">Loading…</div></section>`).join("")}</div>`;
    scrim.querySelector("[data-close]").focus();
    scrim.querySelectorAll(".questions").forEach((group, i) => {
      const board = boards[i];
      const load = async () => {
        try {
          const snap = await api(`/ui/b/${board.id}`);
          const asks = snap.tacks.filter((t) => t.card?.ask);
          if (!asks.length) {
            group.parentElement.remove();
            if (!scrim.querySelector("section")) close();
            return;
          }
          group.innerHTML = asks.map((t) => `<div><a href="/b/${board.id}/t/${t.id}">${esc(t.title)}
            <span class="mut">${esc(t.card.ask)}</span></a>${dismissButton(t)}</div>`).join("");
          bindDismiss(group, asks, () => Promise.all([load(), refresh()]), board.id);
        } catch {
          group.textContent = "Open the board to see its questions.";
        }
      };
      load();
    });
  }

  // Snap whole grids into place. Reserve room for the page controls only when needed.
  function homeTiles(root, boards, position) {
    const columns = Math.max(3, Math.floor(root.clientWidth / 84));
    const height = innerHeight - root.getBoundingClientRect().top - scrollY - 20;
    const rowHeight = 110; // Matches .home-pages grid-auto-rows.
    const pagerHeight = Math.ceil(boards.length / columns) * rowHeight > height ? 44 : 0;
    const rows = Math.max(1, Math.floor((height - pagerHeight) / rowHeight));
    const size = columns * rows;
    const count = Math.ceil(boards.length / size);
    const page = Math.min(Math.floor(position.tile / size), count - 1);
    const tile = (b) => `<a href="/b/${b.id}" title="${esc(b.title)}">
      <span class="board-icon" style="background:${boardTint(b)}"><span aria-hidden="true">${initials(b)}</span>${boardBadge(b)}</span>
      <span class="board-label">${esc(b.title)}</span></a>`;
    root.innerHTML = `<div class="home-pages" style="--columns:${columns}">${Array.from({ length: count }, (_, i) =>
      `<div>${boards.slice(i * size, (i + 1) * size).map(tile).join("")}</div>`).join("")}</div>`;
    if (count === 1) return;
    const track = root.firstElementChild;
    track.scrollLeft = page * track.clientWidth;
    const update = homePager(root, count, (i) => { track.scrollLeft = i * track.clientWidth; });
    track.onscroll = () => {
      const i = Math.max(0, Math.min(count - 1, Math.round(track.scrollLeft / track.clientWidth)));
      position.tile = i * size;
      update(i);
    };
    update(page);
  }

  function homePager(root, count, go) {
    root.insertAdjacentHTML("beforeend", `<div class="home-pager">
      <button class="btn icon ghost" aria-label="Previous">${I.back}</button><span aria-live="polite"></span>
      <button class="btn icon ghost" aria-label="Next">${I.next}</button></div>`);
    const [prev, label, next] = root.lastElementChild.children;
    return (i) => {
      label.textContent = `${i + 1} / ${count}`;
      prev.onclick = () => go((i + count - 1) % count, -1);
      next.onclick = () => go((i + 1) % count, 1);
    };
  }

  function homeStack(root, boards, position) {
    root.innerHTML = '<div class="home-stack"></div>';
    const deck = root.firstElementChild;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const count = boards.length;
    let index = Math.max(0, boards.findIndex((b) => b.id === position.front));
    let direction = 1, drag, moved;
    const layers = Math.min(count, 3);
    const card = (offset) => {
      const b = boards[(index + direction * offset + count) % count];
      const link = document.createElement("a");
      link.href = "/b/" + b.id;
      link.draggable = false;
      link.inert = offset !== 0;
      if (offset === layers) link.style.opacity = 0;
      link.style.background = boardTint(b);
      link.innerHTML = `<span aria-hidden="true">${initials(b)}</span>${boardBadge(b)}
        <strong>${esc(b.title)}</strong>${plural(b.tack_count, "tack", "tacks")}`;
      deck.prepend(link);
      return link;
    };
    // One extra card waits behind the two visible edges, including across wraparound.
    const cards = [card(0)];
    const fill = () => {
      while (cards.length <= layers) cards.push(card(cards.length));
    };
    position.front = boards[index].id;
    if (count === 1) return;
    const update = homePager(root, count, (_, step) => flip(step, 0));
    update(index);

    const pose = (x) => {
      const tilt = Math.max(-1, Math.min(1, x / 360));
      return `translate3d(${x}px, ${-12 * Math.abs(tilt)}px, 0) rotate(${9 * tilt}deg)`;
    };
    const arrange = (x, transition = "") => {
      const progress = Math.min(1, Math.abs(x) / 300);
      cards.forEach((link, i) => {
        const depth = Math.min(layers - 1, i - progress);
        link.style.transition = transition;
        link.style.transform = i ? `translateY(${-12 * depth}px) scale(${1 - .067 * depth})` : pose(x);
        link.style.opacity = i === layers ? progress : 1;
      });
    };
    const prepare = (step) => {
      if (direction === step || count === 2) return;
      direction = step;
      // New cards are prepended, so fade the old edges below the replacement deck.
      for (const link of cards.splice(1)) {
        if (reduced.matches) link.remove();
        else {
          link.style.zIndex = "-1";
          link.animate([{ opacity: 0 }], 110).onfinish = () => link.remove();
        }
      }
      fill();
    };
    const settle = () => arrange(0, "transform 340ms cubic-bezier(.2,.85,.3,1.13), opacity 240ms");
    function flip(step, x) {
      drag = null;
      prepare(step);
      arrange(x);
      const outgoing = cards.shift();
      outgoing.inert = true;
      index = (index + step + count) % count;
      cards[0].inert = false;
      fill();
      position.front = boards[index].id;
      update(index);
      if (reduced.matches) {
        outgoing.remove();
        arrange(0);
        return;
      }
      const end = -step * Math.max(Math.abs(x), innerWidth / 2 + 260);
      const duration = Math.max(150, 320 * (1 - Math.abs(x / end)));
      outgoing.animate([{ transform: pose(x) }, { transform: pose(end) }], {
        duration, easing: "cubic-bezier(.25,.55,.5,1)", fill: "forwards",
      }).onfinish = () => outgoing.remove();
      settle();
    }
    fill();
    arrange(0);
    deck.onpointerdown = (e) => {
      if (!e.isPrimary || e.button !== 0) return;
      moved = false;
      drag = { direction, id: e.pointerId, x: e.clientX, y: e.clientY, last: e.clientX, time: e.timeStamp, speed: 0 };
    };
    deck.onpointermove = (e) => {
      if (drag?.id !== e.pointerId) return;
      let dx = e.clientX - drag.x;
      if (!moved) {
        const dy = e.clientY - drag.y;
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 6) return;
        moved = true;
        if (Math.abs(dy) > Math.abs(dx)) { drag = null; return; }
        // Catch a returning card where it is, without snapping it to the center.
        const offset = new DOMMatrixReadOnly(getComputedStyle(cards[0]).transform).m41;
        drag.x -= offset;
        dx += offset;
        deck.setPointerCapture(e.pointerId);
      }
      const dt = e.timeStamp - drag.time;
      if (dt > 0) drag.speed = (e.clientX - drag.last) / dt;
      drag.last = e.clientX;
      drag.time = e.timeStamp;
      if (!reduced.matches) {
        if (dx) prepare(dx < 0 ? 1 : -1);
        arrange(dx);
      }
    };
    // A native fling after a quick horizontal swipe can swallow the next tap.
    deck.addEventListener("touchmove", (e) => {
      if (drag && moved && e.cancelable && e.touches.length === 1) e.preventDefault();
    }, { passive: false });
    deck.onpointerup = deck.onpointercancel = (e) => {
      if (drag?.id !== e.pointerId) return;
      const { x, time, speed, direction: original } = drag;
      drag = null;
      if (!moved) return;
      const dx = e.clientX - x;
      const flick = e.timeStamp - time < 80 && speed * Math.sign(dx) > .55;
      if (e.type === "pointerup" && Math.abs(dx) >= (flick ? 18 : 72)) {
        flip(dx < 0 ? 1 : -1, dx);
      } else {
        prepare(original);
        settle();
      }
    };
    deck.onclick = (e) => { if (moved && e.detail) e.preventDefault(); };
  }

  async function homePage() {
    const phone = matchMedia("(max-width: 960px)");
    const views = ["Home", "List", "Stack", "Cards"];
    let view = "Home", data;
    const position = { tile: 0, front: null };
    try {
      const saved = localStorage.getItem("tack:homeView");
      if (views.includes(saved)) view = saved;
    } catch {}
    const render = async () => {
      let next;
      try { next = await api("/ui/home"); } catch (e) { toast(e.message); return; }
      if (phone.matches && view !== "Cards" && JSON.stringify(next) === JSON.stringify(data)) return;
      data = next;
      paint();
    };
    const paint = () => {
      if (!data) return;
      const needs = data.boards.filter((b) => b.needs_you > 0);
      const expiring = data.boards.filter((b) => b.expires_at).sort((a, b) => a.expires_at - b.expires_at);
      const cover = (b) => {
        const items = JSON.parse(b.cover_json || "[]").slice(0, 5);
        if (!items.length) return `<div class="cover" aria-hidden="true"><div class="tile" style="grid-column:span 3;grid-row:span 2;display:grid;place-items:center">Empty</div></div>`;
        return `<div class="cover" aria-hidden="true">${items.map((it, i) => `<div class="tile${i % 3 === 0 ? " ink" : ""}"${i === 0 && items.length < 5 ? ' style="grid-row:span 2"' : ""}>${esc(it.title)}</div>`).join("")}</div>`;
      };
      const total = needs.reduce((n, b) => n + b.needs_you, 0);
      const cards = () => `<div class="boards">${data.boards.map((b) => `<a class="bcard" href="/b/${b.id}">${cover(b)}<div><div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><span style="font-weight:500;font-size:15px">${phone.matches ? boardMark(b) : ""}${esc(b.title)}</span>${b.needs_you ? boardBadge(b) : b.working ? `<span class="dots" title="${esc(b.working)}"><i></i><i></i><i></i></span>` : ""}</div><div class="mut" style="font-size:12.5px">${b.working ? esc(b.working) : `${plural(b.tack_count, "tack", "tacks")}${b.shared ? " · shared" : ""} · ${ago(b.updated_at)}`}</div></div></a>`).join("")}</div>`;
      app.innerHTML = `<div class="main">
        <header class="top"><a class="crumb brand" href="/" style="color:var(--fg);font-size:15px">${I.pin}<b>tack</b></a>
          <a class="btn" href="/settings">Settings</a><button class="btn primary" id="newBoard">${I.plus}New board</button></header>
        <div class="page home-page">
          ${keyBanner(data.waiting)}
          ${!phone.matches && total ? `<section class="sec" aria-label="Needs you"><h2>Needs you <span>${total}</span></h2>
            <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr))">${needs.map((b) => `<a class="need" href="/b/${b.id}"><span class="chip inv">${b.needs_you}</span><div style="flex:1;min-width:0"><div style="font-weight:500">${esc(b.title)}</div><div class="mut" style="font-size:12.5px">${plural(b.needs_you, "tack needs", "tacks need")} you</div></div></a>`).join("")}</div></section>` : ""}
          <section class="sec" aria-label="Boards">${data.boards.length ? `<div class="home-head"><h2>Boards <span>${data.boards.length}</span></h2>
            ${phone.matches && total ? `<button class="btn" id="homeNeeds" aria-haspopup="dialog">Needs you <span class="chip inv">${total}</span>${I.next}</button>` : ""}</div>
            ${phone.matches ? `<div class="seg home-views" role="group" aria-label="Board view">${views.map((v) => `<button>${v}</button>`).join("")}</div>` : ""}
            <div id="homeBoards"></div>`
              : `<div class="empty">${I.pin}<h2>Your boards will show up here</h2><p>Ask your agent to make you something, like “compare these three laptops on Tack” or “tack a packing list for my trip”.</p></div>`}
          </section>
          ${expiring.length ? `<section class="sec" aria-label="Expiring soon"><h2>Expiring soon</h2>${expiring.map((b) => `<div class="row" style="background:none;padding:10px 0;border-radius:0;box-shadow:inset 0 -1px 0 var(--line)"><a href="/b/${b.id}">${esc(b.title)}</a><span class="mut">${until(b.expires_at)}</span></div>`).join("")}</section>` : ""}
        </div></div>`;
      document.getElementById("newBoard").onclick = () => boardSheet(null);
      bindKeyButtons(app, data.waiting, render);
      const trigger = document.getElementById("homeNeeds");
      if (trigger) trigger.onclick = () => needsSheet(needs, render);
      const root = document.getElementById("homeBoards");
      if (!root) return;
      const buttons = app.querySelectorAll(".home-views button");
      const select = () => {
        buttons.forEach((btn) => btn.setAttribute("aria-pressed", String(btn.textContent === view)));
        if (!phone.matches || view === "Cards") root.innerHTML = cards();
        else if (view === "List") root.innerHTML = data.boards.map((b) =>
          `<a class="board-line" href="/b/${b.id}">${boardMark(b)}<span class="line-title">${esc(b.title)}</span>${boardBadge(b)}${I.next}</a>`).join("");
        else if (view === "Stack") homeStack(root, data.boards, position);
        else homeTiles(root, data.boards, position);
      };
      buttons.forEach((btn) => btn.onclick = () => {
        view = btn.textContent;
        try { localStorage.setItem("tack:homeView", view); } catch {}
        select();
      });
      select();
    };
    phone.addEventListener("change", paint);
    window.addEventListener("resize", debounce(() => {
      const root = document.getElementById("homeBoards");
      if (root && phone.matches && view === "Home") homeTiles(root, data.boards, position);
    }, 120));
    await render();
    setInterval(() => { if (!document.hidden) render(); }, 20000);
  }

  // ---- settings ------------------------------------------------------------------------------
  // How an agent wakes up, set by hand: the advanced path, for another header or for Checks in.
  // Keys and header values only go one way: an empty field keeps the stored one, which Tack never shows again.
  function wakeSheet(agent, wake, onSaved) {
    const { scrim, close } = openSheet({ center: true });
    const h = agent.wake_headers[0];
    let mode = agent.wake_method === "webhook" || agent.wake_method === "needs_key" ? "webhook" : "checkin";
    scrim.innerHTML = `<form class="sheet" role="dialog" aria-label="How ${esc(agent.name)} wakes up">${sheetHead(`How ${agent.name} wakes up`)}
      <div><div class="seg" role="group" aria-label="How it wakes up" style="grid-template-columns:repeat(2,minmax(0,1fr))">${["webhook", "checkin"].map((m) => `<button type="button" data-mode="${m}">${wake[m][0]}</button>`).join("")}</div>
        <p class="mut" id="wakeHint" style="margin:8px 0 0;font-size:12.5px"></p></div>
      <div id="hookFields" style="display:flex;flex-direction:column;gap:14px">
        <div><label class="lbl" for="wakeUrl">Webhook address</label><input class="field" id="wakeUrl" type="url" inputmode="url" placeholder="https://" autocomplete="off" spellcheck="false" value="${esc(agent.wake_url || "")}"></div>
        <div><label class="lbl" for="wakeKey">Key <span>(if its service gave you one)</span></label><input class="field mono" id="wakeKey" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${agent.wake_key ? `Leave empty to keep ${esc(agent.wake_key)}` : "Paste the key"}">
          <p class="mut" style="margin:6px 0 0;font-size:12.5px">Tack sends it with each wake-up and never shows it again.</p></div>
        <div id="hdrFields" style="display:flex;flex-direction:column;gap:14px"${h ? "" : " hidden"}>
          <div><label class="lbl" for="hdrName">Header</label><input class="field" id="hdrName" autocomplete="off" spellcheck="false" placeholder="X-Api-Key" value="${esc(h ? h.name : "")}"></div>
          <div><label class="lbl" for="hdrValue">Value</label><input class="field" id="hdrValue" autocomplete="off" spellcheck="false" placeholder="${h ? `Leave empty to keep ${esc(h.value)}` : ""}"></div>
        </div>
        ${h ? "" : `<button type="button" class="linkbtn" id="useHeader" style="align-self:flex-start;margin:-10px 0 -6px -4px">Use a different header</button>`}
        ${shareBox(agent)}
        <div class="testrow" hidden><span id="wakeResult" role="status"></span></div>
      </div>
      <div class="sheetfoot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" type="submit">Save</button></div></form>`;
    const $ = (id) => scrim.querySelector(id);
    const setMode = (m) => {
      mode = m;
      scrim.querySelectorAll("[data-mode]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === m)));
      $("#hookFields").hidden = m !== "webhook";
      $("#wakeHint").textContent = wake[m][1];
    };
    setMode(mode);
    scrim.querySelectorAll("[data-mode]").forEach((b) => (b.onclick = () => setMode(b.dataset.mode)));
    if ($("#useHeader")) $("#useHeader").onclick = () => { $("#useHeader").remove(); $("#hdrFields").hidden = false; $("#hdrName").focus(); };
    (mode === "webhook" ? $(agent.wake_url ? "#wakeKey" : "#wakeUrl") : scrim.querySelector(`[data-mode="checkin"]`)).focus();
    scrim.querySelector("form").onsubmit = async (e) => {
      e.preventDefault();
      const submit = scrim.querySelector("[type=submit]");
      const done = (text) => { close(); toast(text); onSaved(); };
      submit.disabled = true;
      if (mode === "webhook") {
        const header = $("#hdrFields").hidden ? undefined : { name: $("#hdrName").value.trim(), value: $("#hdrValue").value.trim() };
        await saveWebhook(agent, { method: "webhook", url: $("#wakeUrl").value.trim(), key: $("#wakeKey").value.trim(), header, share: shareValue(scrim) }, $("#wakeResult"), done);
      } else {
        try { await api(`/ui/agents/${agent.id}/wake`, { method: "PATCH", body: { method: "checkin" } }); done(`${agent.name} checks in now`); }
        catch (err) { toast(err.message); }
      }
      submit.disabled = false;
    };
  }

  async function settingsPage() {
    let newKey = null;
    const wake = {
      webhook: ["Webhook", "A webhook is a small message Tack sends to your agent the moment you respond, so it can act right away instead of waiting for you to ask."],
      email: ["Email", "Tack emails your agent's inbox when you respond, which starts it working."],
      needs_key: ["Waiting for its key", "It sent its webhook address. Paste the key from its service, and Tack wakes it the moment you respond. Until then, anything you send waits for it to check in."],
      checkin: ["Checks in", "This agent looks for new responses on its own schedule. Anything you send waits until then."],
      none: ["Doesn't wake up", "Tell the agent in chat when you've responded on a tack."],
    };
    // How an agent wakes up as it works today: through another agent's shared webhook, or its own way.
    const wakeOf = (a) => {
      const from = a.shared_wake && a.shared_wake.from.name;
      if (from && a.wake_method === "needs_key") return [wake.needs_key[0], `It sent its webhook address. Paste the key from its service, and Tack wakes it directly. Until then, it wakes through ${from}'s webhook.`];
      if (from) return [`Through ${from}'s webhook`, `${from}'s webhook wakes your ${a.platform ? a.platform.name + " " : ""}agents that have none of their own: a small message Tack sends the moment you respond. It says the answer is for ${a.name}, so ${from} can pass it on.`];
      return wake[a.wake_method] || wake.checkin;
    };
    const render = async () => {
      const [{ agents, origin }, { shares }, home] = await Promise.all([api("/ui/agents"), api("/ui/shares"), api("/ui/home")]);
      const boardTitle = (id) => (home.boards.find((b) => b.id === id) || {}).title || "A board";
      app.innerHTML = `<div class="main">
        <header class="top"><a class="btn ghost" href="/">${I.back}<span>Boards</span></a><div class="crumb"><b>Settings</b></div></header>
        <div class="page" style="max-width:880px">
          <div><h1>Agents</h1><p class="mut" style="margin:4px 0 0">The assistants that can tack things to your boards, and how Tack lets each one know when you respond.</p></div>
          ${agents.map((a) => { const w = wakeOf(a); return `<section class="agent" aria-label="${esc(a.name)}">
            <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap"><span class="av" style="border-radius:10px;width:36px;height:36px;box-shadow:none">${esc(initial(a.name))}</span>
              <div style="flex:1 1 180px;min-width:0"><div style="font-weight:600;font-size:15px" data-name="${a.id}">${esc(a.name)}</div><div class="mut" style="font-size:12.5px">${a.platform ? esc(a.platform.name) + " · " : ""}Connected ${ago(a.created_at)}${a.last_seen_at ? " · last active " + ago(a.last_seen_at) : ""}</div></div>
              ${a.setup ? `<span class="chip" title="Steps ${esc(a.name)} walks you through. Ask it to finish setting up Tack with you.">Set up: ${a.setup.answered} of ${a.setup.total}</span>` : ""}
              <span class="chip">${esc(w[0])}</span>
              ${a.wake_method === "needs_key" ? `<button class="btn primary" data-connect="${a.id}">${I.key}Paste key</button>` : ""}
              <button class="btn" data-rename="${a.id}">Rename</button>
              ${a.id !== "primary" ? `<button class="btn" data-del="${a.id}">Disconnect</button>` : ""}</div>
            <div class="facts">
              <div class="fact"><span class="k">How it connects</span><span class="v">${a.connects_via === "api" ? "Web API" : "MCP connector"}</span><span class="d">${a.id === "primary" ? "The agent that installed Tack. It uses the install key." : "It has its own key, which you can revoke here."}</span></div>
              <div class="fact"><span class="k">How it wakes up</span><span class="v">${esc(w[0])}</span><span class="d">${esc(w[1])}</span>
                <button class="linkbtn" data-wake="${a.id}">${a.wake_url ? "Edit webhook" : "Set up webhook"}</button></div>
              ${a.wake_url ? `<div class="fact"><span class="k">Webhook address</span><span class="v mono" style="font-size:12px;word-break:break-all">${esc(a.wake_url.replace(/(\/\/[^/]+\/).{0,}(.{8})$/, "$1…$2"))}</span>
                ${a.wake_key ? `<span class="d mono" style="font-size:11.5px">Key ${esc(a.wake_key)}</span>` : ""}
                ${a.wake_headers.map((h) => `<span class="d mono" style="font-size:11.5px;word-break:break-all">${esc(h.name)}: ${esc(h.value)}</span>`).join("")}
                <span class="d">${a.wake_method === "needs_key" ? "Waiting for the key from its service." : a.wake_key ? "Each wake-up carries your key and is signed with it." : "Signed with a secret only Tack and your agent know."}</span>
                ${a.wake_shared && a.platform ? `<span class="d">It also wakes your other ${esc(a.platform.name)} agents that have no webhook of their own.</span>` : ""}</div>` : ""}
            </div></section>`; }).join("")}
          <section style="border-radius:16px;background:var(--soft);padding:18px;display:flex;flex-direction:column;gap:10px" aria-label="Connect another agent">
            <h2 style="margin:0;font-size:15px">Connect another agent</h2>
            ${newKey ? `<p class="mut" style="margin:0;font-size:13.5px">Paste this into your agent. The key is shown once.</p>
              <div class="linkbox" style="background:var(--bg);align-items:flex-start"><span style="white-space:pre-wrap;word-break:break-all">${esc(newKey.prompt)}</span><button class="btn primary" id="copyPrompt">Copy</button></div>`
              : `<p class="mut" style="margin:0;font-size:13.5px">Give it a name, then paste the prompt into any assistant. It sets itself up.</p>
              <form id="newAgent" style="display:flex;gap:8px;flex-wrap:wrap"><input class="field" name="name" placeholder="Muse" aria-label="Agent name" maxlength="60" autocomplete="off" style="flex:1 1 200px;width:auto;background:var(--bg)"><button class="btn primary">Create key</button></form>`}
          </section>
          <div><h1 style="font-size:20px">Share links</h1><p class="mut" style="margin:4px 0 0">Every link that's still open.</p></div>
          <div class="links">${shares.length ? shares.map((l) => shareLine(l, boardTitle(l.board_id))).join("") : `<p class="mut" style="font-size:13px;margin:0">No open links.</p>`}</div>
          <div><h1 style="font-size:20px">Appearance</h1><p class="mut" style="margin:4px 0 12px">Applies to this browser.</p>
            <div class="seg" id="theme" style="grid-template-columns:repeat(3,minmax(0,1fr));max-width:340px" role="group" aria-label="Theme">${[["system", "System"], ["light", "Light"], ["dark", "Dark"]].map(([v, l]) => `<button data-mode="${v}" aria-pressed="${theme() === v}">${l}</button>`).join("")}</div></div>
          <div><h1 style="font-size:20px">This Tack</h1><p class="mut mono" style="margin:6px 0 0;font-size:12.5px">${esc(origin)}</p></div>
          <form method="post" action="/auth/sign-out"><button class="btn">Sign out</button></form>
        </div></div>`;
      app.querySelectorAll("[data-rename]").forEach((b) => (b.onclick = () => {
        const a = agents.find((x) => x.id === b.dataset.rename);
        inlineRename(app.querySelector(`[data-name="${a.id}"]`), a.name, (name) => api(`/ui/agents/${a.id}`, { method: "PATCH", body: { name } }), render, 60);
      }));
      app.querySelectorAll("[data-wake]").forEach((b) => (b.onclick = () => wakeSheet(agents.find((x) => x.id === b.dataset.wake), wake, render)));
      bindKeyButtons(app, agents, render);
      app.querySelectorAll("[data-del]").forEach((b) => (b.onclick = async () => { if (b.dataset.sure) { await api(`/ui/agents/${b.dataset.del}`, { method: "DELETE" }); render(); } else { b.dataset.sure = "1"; b.textContent = "Press again to disconnect"; } }));
      app.querySelectorAll("[data-revoke]").forEach((b) => (b.onclick = async () => { await api(`/ui/shares/${b.dataset.revoke}`, { method: "DELETE" }); toast("Link revoked"); render(); }));
      app.querySelectorAll("[data-mode]").forEach((b) => (b.onclick = () => {
        const t = b.dataset.mode;
        try { if (t === "system") localStorage.removeItem("tack:theme"); else localStorage.setItem("tack:theme", t); } catch {}
        window.__tackTheme(t);
        app.querySelectorAll("[data-mode]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      }));
      const f = document.getElementById("newAgent");
      if (f) f.onsubmit = async (e) => { e.preventDefault(); newKey = await api("/ui/agents", { method: "POST", body: { name: f.name.value.trim() || "New agent" } }); render(); };
      const cp = document.getElementById("copyPrompt");
      if (cp) cp.onclick = async () => { try { await navigator.clipboard.writeText(newKey.prompt); toast("Copied"); } catch { toast("Select the text to copy it"); } };
      return agents;
    };
    const agents = await render();
    // The link an agent sends with connect_wakeup's needs_key: /settings?connect=<agent id>.
    const connect = new URLSearchParams(location.search).get("connect");
    if (connect) {
      history.replaceState(null, "", location.pathname);
      const a = agents.find((x) => x.id === connect);
      if (!a) toast("That agent isn't connected anymore");
      else if (a.wake_method === "needs_key") keySheet(a, render);
      else if (a.wake_method === "webhook") toast(`${a.name}'s webhook is already set up`);
    }
  }

  const pages = { board: boardPage, tack: tackPage, home: homePage, settings: settingsPage };
  (pages[C.page] || (() => {}))();
})();
