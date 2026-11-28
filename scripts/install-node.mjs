// Install or update Tack from a terminal, using the same install function agents run.
//
//   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... node scripts/install-node.mjs
//
// The token needs "Workers Scripts: Edit" on the account. Uses dist/ if present (npm run build),
// otherwise downloads the latest release.
import { readFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { installTack } = require("./install.cjs");

const token = process.env.CLOUDFLARE_API_TOKEN;
const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
if (!token || !accountId) {
  console.error("Set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID.");
  process.exit(1);
}

const request = async (method, path, body) => {
  const init = { method, headers: { authorization: `Bearer ${token}` } };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers["content-type"] = "application/json";
  }
  const res = await fetch(`https://api.cloudflare.com/client/v4${path}`, init);
  return res.json();
};

const local = existsSync("dist/tack.js") && existsSync("dist/tack-content.js");
const result = await installTack({
  accountId,
  request,
  appJs: local ? readFileSync("dist/tack.js", "utf8") : undefined,
  contentJs: local ? readFileSync("dist/tack-content.js", "utf8") : undefined,
  releaseBase: process.env.TACK_RELEASE_BASE,
});
console.log(JSON.stringify(result, null, 2));
if (result.admin_key) console.log("\nKeep the admin_key somewhere safe. It is shown only once.");
if (result.sign_in_url) console.log(`\nOpen this link to sign in. It works once and lasts 30 minutes.\n${result.sign_in_url}`);
