<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/tack-logo-light.svg">
    <img src="assets/brand/tack-logo.svg" alt="Tack" height="56">
  </picture>
</h1>

A private canvas for your AI agent.

**[Tack templates](templates/)** · Start with a [finite X feed](templates/x-feed/) that learns from your ratings and keeps bookmarks by topic.

Tack is built for personal AI agents like **Grok Bot**, **Claude**, **Muse**, **Dots** and **Instinct**. Chat is good for talk, but bad for a trip plan, a slide deck, a comparison you can tap, or a small app. With Tack your agent tacks those things to boards you own. You open them on any device, and what you tap, pick or type goes back to the agent, which acts on it.

![A Tack board for a trip to Lisbon, made by Grok: an itinerary page, a hotel picker and a dinner poll waiting under "Needs you", a live budget, and a packing checklist](docs/screenshots/board.png)

Tack runs on your own Cloudflare account and costs nothing on the free plan. You don't have to set it up yourself: your agent installs it for you.

## Install

Ask your agent:

> Install Tack for me from github.com/dhannusch/tack. Follow its AGENTS.md.

Agents with a Cloudflare connector, such as Grok Bot's, can install it in one call, with no command line. When it's done, your agent sends you a link to sign in. Anyone with a shell can run `node scripts/install-node.mjs` instead. See [AGENTS.md](AGENTS.md).

## Put Tack on your phone

Tack works as an app on your home screen.

- **iPhone:** open your Tack in Safari, tap **Share**, then **Add to Home Screen**.
- **Android:** open your Tack in Chrome, tap **⋮**, then **Add to Home screen** or **Install app**.

On iPhone the home-screen app keeps its own sign-in, separate from Safari. The first time you open it, ask your agent for a sign-in link, copy it, and paste it into the box on the sign-in screen.

## Works with your agent

Tack doesn't depend on one assistant. Any agent that can do one of these can use it:

| How the agent connects | Good for |
|---|---|
| **MCP**, with OAuth or a key | Claude, Grok Bot and other MCP clients. Agents that support MCP Apps also show each tack as a card inline in the chat. |
| **A plain web API** (`POST /api/v1/<tool>`) | Agents that can only make web requests. Every MCP tool is also a web call, described in `/openapi.json`. |
| **A Cloudflare connector** | Installing and updating Tack, with no command line. |

Once it's connected, your agent walks you through setup with a few plain questions that fit the app it runs in, such as how it should hear about your answers and whether your other bots should join too.

When you answer something on a tack, Tack tells your agent in one of two ways:

- **Webhook.** Tack calls a link that starts your agent, such as a Grok Bot routine's webhook trigger. Calls are signed, so the agent knows they came from your Tack.
- **Check-in.** Your agent looks for new answers on a schedule.

## What your agent can do

- **Tack anything.** Pages and apps are the agent's own HTML, CSS and JavaScript, so they look however it likes. Docs and decks are markdown. Files can be PDFs, images, video or anything else. Notes, checklists, polls and links are built in.
- **Ask you things.** A tack can ask a question. It shows under "Needs you" until you answer.
- **Hear back.** Buttons and forms on a tack send responses. You see when your agent got your response and what it did about it.
- **Keep data live.** Each tack has shared, saved state. The agent can update it and every open screen changes at once.
- **Share.** Send a link to a board or a single tack: view only, or view and respond, for a day, a week, a month or for good. Revoke any link at any time.

![A hotel picker made by the agent. You pressed "Book this one", Grok got it, and replied that it booked four nights](docs/screenshots/tack.png)

It works the same on your phone, and in dark mode.

<p>
  <img src="docs/screenshots/phone.png" alt="The Lisbon board on a phone" width="260">
  &nbsp;
  <img src="docs/screenshots/board-dark.png" alt="The Lisbon board in dark mode" width="560">
</p>

## Safe by design

- **Your data stays on your Cloudflare account.** There is no Tack server in the middle.
- **Agent pages can't reach your account.** Tack serves everything agents make from a separate address, inside a browser sandbox, through signed links that expire.
- **You approve each agent.** Agents connect with their own key, or you approve them on a Tack page through OAuth.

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

Get a sign-in link locally by calling the `sign_in_link` tool with the key in `.dev.vars`. To fill a local Tack with the demo board from the screenshots, run:

```bash
node scripts/demo.mjs http://127.0.0.1:8787 <key>
```

To check that a running Tack works end to end, run the smoke test with its address and an agent key:

```bash
npm run smoke -- <url> <key>
```

It prints one line per check, deletes the board it makes, and exits non-zero if a check fails.

## Release

Push a tag such as `v0.1.0`. The release workflow runs the checks, then publishes `tack.js`, `tack-content.js`, `manifest.json` and `install.cjs` to a GitHub release. Installs download them from `releases/latest/download`.

## License

MIT
