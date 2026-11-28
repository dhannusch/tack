/**
 * Installs or updates Tack on a Cloudflare account using only the Cloudflare API.
 *
 * Written to run in one call of an agent's Cloudflare connector (an `execute`-style tool that
 * runs JavaScript against the Cloudflare API), and also from Node (scripts/install-node.mjs). This file is install.cjs so Node can load it; agents can paste the function as is.
 * It needs no build step: it uploads the two prebuilt bundles from a release.
 *
 *   const result = await installTack({
 *     accountId,                        // the Cloudflare account to install into
 *     request,                          // (method, path, body?) => parsed Cloudflare API JSON
 *     appJs, contentJs,                 // bundle sources; fetched from releaseBase if left out
 *     releaseBase,                      // e.g. "https://github.com/dhannusch/tack/releases/latest/download"
 *     waitSeconds,                      // how long a fresh install waits for Tack to answer (default 90)
 *   });
 *
 * `request` receives paths like "/accounts/<id>/workers/scripts/tack" and a body that is a plain
 * object (send as JSON) or FormData (send as multipart). It returns the API's JSON envelope.
 *
 * Fresh install: creates both Workers, their Durable Objects, turns on their workers.dev
 * addresses and generates TACK_ADMIN_KEY. Returns the key once. It is the installing agent's key.
 * Then waits for the new address to answer and returns a sign-in link for the person as sign_in_url.
 * Update: replaces the code and keeps the existing secret and data.
 */
async function installTack({ accountId, request, appJs, contentJs, releaseBase, appName = "tack", contentName = "tack-content", compatibilityDate = "2026-11-01", waitSeconds = 90 }) {
  const steps = [];
  const ok = (res, what) => {
    if (!res || res.success === false) {
      const msg = (res && res.errors && res.errors.map((e) => `${e.code}: ${e.message}`).join("; ")) || "no response";
      throw new Error(`${what} failed: ${msg}`);
    }
    steps.push(what);
    return res.result;
  };
  const base = `/accounts/${accountId}/workers`;

  // 1. The account's workers.dev subdomain decides both addresses.
  const sub = ok(await request("GET", `${base}/subdomain`), "Read workers.dev subdomain");
  if (!sub || !sub.subdomain) {
    throw new Error("This account has no workers.dev subdomain yet. Open Workers & Pages in the Cloudflare dashboard once to choose one, then run the install again.");
  }
  const appUrl = `https://${appName}.${sub.subdomain}.workers.dev`;
  const contentUrl = `https://${contentName}.${sub.subdomain}.workers.dev`;

  // 2. Fresh install or update?
  const scripts = ok(await request("GET", `${base}/scripts`), "List Workers") || [];
  const existing = scripts.find((s) => s.id === appName);
  const fresh = !existing;

  // 3. Code: given, or from the release.
  if (!appJs || !contentJs) {
    if (!releaseBase) throw new Error("Pass appJs and contentJs, or releaseBase to download them");
    const get = async (f) => {
      const r = await fetch(`${releaseBase}/${f}`);
      if (!r.ok) throw new Error(`Couldn't download ${f}: ${r.status}`);
      return r.text();
    };
    appJs = appJs || (await get("tack.js"));
    contentJs = contentJs || (await get("tack-content.js"));
    steps.push("Downloaded release bundles");
  }

  let adminKey = null;
  if (fresh) {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    adminKey = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }

  // 4. The app Worker, with its Durable Objects.
  const appMeta = {
    main_module: "tack.js",
    compatibility_date: compatibilityDate,
    observability: { enabled: true },
    bindings: [
      { type: "durable_object_namespace", name: "HOME", class_name: "Home" },
      { type: "durable_object_namespace", name: "BOARD", class_name: "Board" },
      { type: "plain_text", name: "CONTENT_ORIGIN", text: contentUrl },
      ...(fresh ? [{ type: "secret_text", name: "TACK_ADMIN_KEY", text: adminKey }] : []),
    ],
    ...(fresh ? { migrations: { new_tag: "v1", new_sqlite_classes: ["Home", "Board"] } } : { keep_bindings: ["secret_text", "r2_bucket"] }),
  };
  ok(await request("PUT", `${base}/scripts/${appName}`, moduleForm(appMeta, "tack.js", appJs)), fresh ? "Created the Tack Worker" : "Updated the Tack Worker");
  ok(await request("POST", `${base}/scripts/${appName}/subdomain`, { enabled: true, previews_enabled: false }), "Turned on the Tack address");

  // 5. The content Worker: a separate hostname that only serves sandboxed tack content.
  const contentMeta = {
    main_module: "tack-content.js",
    compatibility_date: compatibilityDate,
    bindings: [{ type: "service", name: "APP", service: appName, entrypoint: "ContentEntrypoint" }],
  };
  ok(await request("PUT", `${base}/scripts/${contentName}`, moduleForm(contentMeta, "tack-content.js", contentJs)), "Deployed the content Worker");
  ok(await request("POST", `${base}/scripts/${contentName}/subdomain`, { enabled: true, previews_enabled: false }), "Turned on the content address");

  // 6. Fresh install: wait for the new address to answer, then make the person's sign-in link.
  let signInUrl = null;
  if (fresh && typeof fetch === "function") {
    const until = Date.now() + waitSeconds * 1000;
    while (!signInUrl && Date.now() < until) {
      try {
        const health = await fetch(`${appUrl}/health`, { signal: AbortSignal.timeout(10_000) });
        if (health.ok) {
          const res = await fetch(`${appUrl}/api/v1/sign_in_link`, {
            method: "POST",
            headers: { authorization: `Bearer ${adminKey}`, "content-type": "application/json" },
            body: "{}",
            signal: AbortSignal.timeout(10_000),
          });
          signInUrl = (await res.json()).result?.url ?? null;
        }
      } catch {
        // Not answering yet.
      }
      if (!signInUrl) await new Promise((r) => setTimeout(r, Math.min(5_000, until - Date.now())));
    }
    if (signInUrl) steps.push("Made a sign-in link");
  }

  const signInStep = signInUrl
    ? "Give the person sign_in_url so they can open their Tack. It works once and lasts 30 minutes."
    : `Tack isn't answering yet. New workers.dev addresses can take a few minutes. Once ${appUrl}/health answers, call sign_in_link and give the link to the person.`;
  return {
    fresh,
    app_url: appUrl,
    content_url: contentUrl,
    mcp_url: `${appUrl}/mcp`,
    admin_key: adminKey,
    sign_in_url: signInUrl,
    steps,
    next: fresh
      ? [
          signInStep,
          `Add Tack to yourself as an MCP connector at ${appUrl}/mcp with the header "Authorization: Bearer <admin_key>" (or use the web API at ${appUrl}/api/v1/...).`,
          "Call connect_wakeup to set how Tack wakes you.",
        ]
      : ["Tack was updated. Your boards, agents and links are unchanged."],
  };
}

function moduleForm(metadata, filename, source) {
  const form = new FormData();
  form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
  form.append(filename, new Blob([source], { type: "application/javascript+module" }), filename);
  return form;
}

if (typeof module !== "undefined") module.exports = { installTack };
