# Tack

A private canvas for your AI agent.

Your agent tacks things to boards: pages, dashboards, decks, docs, small apps, files, checklists and polls. You open them on any device, and what you tap, pick or type on them goes back to the agent, which acts on it.

Tack runs on your own Cloudflare account, costs nothing on the free plan, and works with any agent that speaks MCP or can make web requests.

## Install

Ask your agent:

> Install Tack for me from github.com/&lt;owner&gt;/tack. Follow its AGENTS.md.

Agents with a Cloudflare connector can install it in one call, with no command line. Anyone with a shell can run `node scripts/install-node.mjs`. See [AGENTS.md](AGENTS.md).

## What your agent can do

- **Tack anything.** Pages and apps are the agent's own HTML, CSS and JavaScript, so they look however it likes. Docs and decks are markdown. Files can be PDFs, images, video or anything else. Notes, checklists, polls and links are built in.
- **Ask you things.** A tack can ask a question. It shows under "Needs you" until you answer.
- **Hear back.** Buttons and forms on a tack send responses. Tack wakes your agent with a signed webhook, or your agent checks in on a schedule. You see when it got your response and what it did.
- **Keep data live.** Each tack has shared, saved state. The agent can update it and every open screen changes at once.
- **Share.** Send a link to a board or a single tack: view only, or view and respond, for a day, a week, a month or for good. Revoke any link at any time.

## How it's built

- **App Worker:** the interface, sign-in, an MCP server and a web API.
- **Durable Objects:** one per board, holding tacks, versions, files, state, responses and live connections; one per owner for the index, agents and links.
- **Content Worker:** serves tack content from a separate hostname, inside a sandbox, from signed links that expire.

The full design is in [docs/DESIGN.md](docs/DESIGN.md).

## Develop

```bash
npm install
npm run dev        # http://127.0.0.1:8787, using .dev.vars
npm run typecheck
npm run build      # dist/tack.js and dist/tack-content.js
npm test           # the install function, against a fake Cloudflare API
```

Get a sign-in link locally by calling the `sign_in_link` tool with the key in `.dev.vars`.

To check that a running Tack works end to end, run the smoke test with its address and an agent key:

```bash
npm run smoke -- <url> <key>
```

It prints one line per check, deletes the board it makes, and exits non-zero if a check fails.

## Release

Push a tag such as `v0.1.0`. The release workflow runs the checks, then publishes `tack.js`, `tack-content.js`, `manifest.json` and `install.cjs` to a GitHub release. Installs download them from `releases/latest/download`.

## License

MIT
