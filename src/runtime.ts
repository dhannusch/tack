// window.tack, injected into every page and app tack. The page runs sandboxed with no origin and
// no credentials; it talks to the viewer around it with postMessage, and the viewer (which holds
// the owner's session or the share link) talks to Tack.

export const RUNTIME_JS = /* js */ `(() => {
  if (window.tack) return;
  const inFrame = window.parent && window.parent !== window;
  let seq = 0, readyResolve;
  const pending = new Map(), subs = new Set();
  const ready = new Promise((r) => (readyResolve = r));
  const tack = {
    viewer: null, interactive: false, tack: null, _state: {},
    ready: () => ready,
    send: (type, data) => call("send", { type: String(type || "response"), data: data === undefined ? null : data }),
    toast: (text) => call("toast", { text: String(text) }).catch(() => {}),
    state: {
      get: async (key) => { await ready; const s = await call("state.get"); tack._state = s; return key === undefined ? s : s[key]; },
      set: async (patch, value) => { if (typeof patch === "string") patch = { [patch]: value === undefined ? null : value }; const s = await call("state.set", { patch }); tack._state = s; return s; },
      subscribe: (fn) => { subs.add(fn); return () => subs.delete(fn); },
    },
  };
  function call(op, args) {
    if (!inFrame) return Promise.reject(new Error("Open this tack from its Tack link to use tack." + op));
    const id = ++seq;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      window.parent.postMessage({ __tack: 1, id, op, args }, "*");
      setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error("Tack didn't answer in time")); } }, 20000);
    });
  }
  window.addEventListener("message", (e) => {
    if (e.source !== window.parent) return;
    const m = e.data;
    if (!m || m.__tack !== 1) return;
    if (m.reply) { const p = pending.get(m.reply); if (!p) return; pending.delete(m.reply); m.error ? p.reject(new Error(m.error)) : p.resolve(m.result); return; }
    if (m.event === "init") { tack.viewer = m.viewer; tack.interactive = m.interactive; tack.tack = m.tack; tack._state = m.state || {}; readyResolve(tack); }
    if (m.event === "state") { tack._state = m.state || {}; subs.forEach((fn) => { try { fn(tack._state); } catch (err) { console.error(err); } }); }
  });
  if (inFrame) window.parent.postMessage({ __tack: 1, op: "hello" }, "*"); else readyResolve(tack);
  window.tack = tack;

  const toastErr = (err) => tack.toast(err && err.message ? err.message : "Something went wrong");
  document.addEventListener("click", (e) => {
    const el = e.target && e.target.closest ? e.target.closest("[data-tack-send]") : null;
    if (!el) return;
    e.preventDefault();
    let data = null;
    try { data = JSON.parse(el.getAttribute("data-tack-data") || "null"); } catch {}
    if (data === null) data = { label: (el.textContent || "").trim() };
    tack.send(el.getAttribute("data-tack-send"), data).then(() => tack.toast("Sent")).catch(toastErr);
  });
  document.addEventListener("submit", (e) => {
    const form = e.target && e.target.closest ? e.target.closest("form[data-tack-form]") : null;
    if (!form) return;
    e.preventDefault();
    const data = {};
    new FormData(form).forEach((v, k) => { data[k] = data[k] === undefined ? v : [].concat(data[k], v); });
    tack.send(form.getAttribute("data-tack-form"), data).then(() => { tack.toast("Sent"); if (!form.hasAttribute("data-tack-keep")) form.reset(); }).catch(toastErr);
  });
})();
`;
