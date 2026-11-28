// Builds the two release bundles: dist/tack.js (the app) and dist/tack-content.js (the content
// Worker). Each is a single ES module with no imports except cloudflare:workers, so an agent can
// upload it with one Cloudflare API call. Also writes dist/manifest.json with sizes and hashes.
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url)));
mkdirSync("dist", { recursive: true });

const codeVersion = readFileSync("src/version.ts", "utf8").match(/VERSION = "([^"]+)"/)?.[1];
if (codeVersion !== pkg.version) {
  console.error(`src/version.ts says ${codeVersion} but package.json says ${pkg.version}. Make them match.`);
  process.exit(1);
}
const tag = process.env.GITHUB_REF_TYPE === "tag" ? process.env.GITHUB_REF_NAME : null;
if (tag && tag !== `v${pkg.version}`) {
  console.error(`Tag ${tag} doesn't match package.json version ${pkg.version}.`);
  process.exit(1);
}

const common = {
  bundle: true,
  format: "esm",
  platform: "neutral",
  target: "es2022",
  minify: true,
  legalComments: "none",
  external: ["cloudflare:workers"],
  loader: { ".client.js": "text", ".png": "binary" },
  mainFields: ["module", "main"],
  conditions: ["workerd", "worker", "import"],
};

await build({ ...common, entryPoints: ["src/index.ts"], outfile: "dist/tack.js" });
await build({ ...common, entryPoints: ["content/index.ts"], outfile: "dist/tack-content.js" });

const manifest = { name: "tack", version: pkg.version, compatibility_date: "2026-11-01", files: {} };
for (const f of ["tack.js", "tack-content.js"]) {
  const body = readFileSync(`dist/${f}`);
  manifest.files[f] = { bytes: body.length, sha256: createHash("sha256").update(body).digest("hex") };
}
writeFileSync("dist/manifest.json", JSON.stringify(manifest, null, 2) + "\n");
console.log(manifest);
