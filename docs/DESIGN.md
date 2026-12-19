# Tack design

Status: agreed design for v1, 2026-11-27. Implementation has not started; this document is the spec it will follow.

## 1. What Tack is

Tack is a private canvas for your AI agent. Your agent tacks things to boards: pages, dashboards, decks, documents, small apps, files, notes. You open them on any device, and what you tap, pick or type on them goes back to the agent, which acts on it.

Tack runs on your own Cloudflare account, costs nothing on Cloudflare's free plan, and works with any personal agent: Grok Bot, Muse, Dots, Instinct, Claude, or anything that can make web requests.

## 2. Goals and non-goals

**Goals for v1**

- Agents can tack anything they can express in HTML, CSS and JavaScript, with full control over how it looks.
- Tacks talk back: responses, votes, form input and shared data reach the agent, and the agent can wake up to act on them.
- Boards update live: when the agent changes a tack, every open tab sees it within a second.
- One person owns a Tack. They can share a board or a tack with anyone by link.
- A non-technical person can get Tack running by asking their agent to install it.
- **One-call install.** An agent with a Cloudflare connector (such as one that offers `search` and `execute` over the Cloudflare API) can deploy all of Tack in a single `execute` call, with no command line and no build step. See 12.1 and open question 1.
- Everything in the core runs on Cloudflare's free plan.

**Not in v1**

- Accounts for several people or teams (the data model leaves room for it; see section 14).
- A freeform drag-anywhere canvas (planned as an optional desktop view of the same board).
- Server code inside tacks (planned with Dynamic Workers; see section 15).

## 3. Principles

1. **Any agent.** MCP for agents that support it, a plain web API for the rest, and several ways to wake an agent up. No vendor lock-in in either direction.
2. **Yours.** Your Cloudflare account, your data, open source under MIT.
3. **Free first.** The core runs on Cloudflare's free plan. Anything that needs a paid plan is optional and labeled as such in the UI and the docs.
4. **Agent-installable.** Setup is written for an agent to perform. A person approves things; they never open a terminal.
5. **Private by default.** Nothing is visible to anyone but the owner until it is shared, and every share link can be revoked.
6. **The agent's work is the hero.** Tack's own interface stays neutral so each tack's design stands out.
7. **The loop is visible.** Every response shows whether it reached the agent and what the agent did with it.
8. **Plain words.** Technical terms such as "webhook" can appear, but always with a one-line explanation of what they mean for the person.
9. **Temporary is normal.** Tacks and boards can expire. Tack is a corkboard, not a filing cabinet.

## 4. Concepts

| Term | Meaning |
|---|---|
| **Tack** | One deployment, owned by one person. |
| **Home** | The owner's list of boards, "Needs you" across all boards, settings, agents and share links. |
| **Board** | A topic, such as "Lisbon trip". Holds tacks in optional sections. Can be shared as a whole. |
| **Tack** | One thing on a board. Has a kind, versions, optional shared state, responses and an optional expiry. |
| **Card** | How a tack appears on its board: a live thumbnail, plus an optional summary or question from the agent. |
| **Response** | Something a person sends from a tack to the agent: a pick, a vote, a form, an approval. |
| **Agent** | A connected assistant with its own credentials and its own wake-up method. |
| **Share link** | A capability link to a board or a tack, either view-only or view and respond, with an expiry or none. |

### Tack kinds

| Kind | What the agent provides | Card |
|---|---|---|
| `page` | One HTML document | Live thumbnail |
| `app` | Several files (HTML, JS, CSS, images, data); entry `index.html` | Live thumbnail |
| `doc` | Markdown | Live thumbnail of the rendered doc |
| `deck` | Markdown with slides separated by `---` | First slide |
| `file` | PDF, image, video, audio or any file, uploaded or imported from a URL | Native preview |
| `note` | Short text | Native |
| `checklist` | Items | Native, with progress |
| `poll` | Question and options | Native, with votes |
| `link` | A URL, including posts on X | Native link preview |

`page`, `app`, `doc` and `deck` are free-form: the agent decides the look entirely. The last five are built-in types for common simple cases. They use Tack's own design and need no HTML from the agent.

## 5. Experience

The design canvas with every screen lives outside this repo (see the project notes). This section is the written spec.

### 5.1 Board

- **Header:** board title, a one-line description written by the agent (the owner can edit both, and names a board they make), presence (who is here right now, including the agent while it is working), Activity and Share.
- **Board views** let anyone switch locally between Cards, List, Kanban and Table. The owner can choose **Set as default** for future visits. The board snapshot exposes `default_view`, which defaults to `cards` when absent. Owner PATCH requests and `update_board` accept `cards`, `list`, `kanban` or `table`.
- **List** groups compact rows by section. **Kanban** places the sections side by side, with the same card and section controls. **Table** includes all tacks, sorts by any column and filters by kind. Open questions stay pinned above the table even when filtered.
- **Needs you:** always first. Only the owner can dismiss a question. Any tack whose card asks a question appears here with a short label such as "Pick one" or "Approve".
- **Sections:** optional, created by the agent or the owner, for example Plans and Saved. The owner renames, reorders and deletes them from a menu on each heading, and adds one at the end of the board. Deleting a section moves its tacks to Other, with Undo.
- **Order:** on desktop the owner drags a card within a section or into another, and a line shows where it will land. On phones, Move picks the section and the place.
- **Cards:** a live preview of the real tack, the title, the kind, and one status line. When the agent is working on a tack, the card says what it is doing ("Grok is adding reviews") with a small animated indicator.
- **Activity:** a collapsible side rail listing who did what and when.
- **Phone** layouts use one column for Cards and List. Kanban and Table scroll horizontally inside the board.

### 5.2 Opened tack

- The tack's content fills the screen. Tack adds only a thin top bar: back to the board, title, version, previous and next, Share, and for the owner a More menu: Rename, Move (to another section or board), Open on its own, Remove. Cards on a board offer the same menu on hover.
- Removing a tack archives it and shows a toast with Undo. Previous and next follow the board's order.
- Desktop adds a side panel with three tabs: Responses, Activity and Versions.
- Phone: swipe left and right between tacks, swipe down or tap the close button to return to the board. Swipes can be interrupted and follow the finger.
- **The loop:** after a response, the panel shows three steps: "You picked X", then "Grok got it" (with how it was woken), then Grok's reply. If the agent hasn't picked the response up after a while, the step says so and offers "Remind Grok".

### 5.3 Home

- **Needs you** across all boards.
- **Boards** as covers made from each board's own tacks, with unread counts and a working indicator.
- **Expiring soon:** tacks and boards that will delete themselves, with how long they have left.

### 5.4 Sharing

A bottom sheet on phones and a popover on desktop:

- **What:** whole board or just this tack.
- **They can:** view, or view and respond.
- **Link stops working:** 1 day, 7 days (default), 30 days or never.
- **Active links:** every live link with its scope, access, expiry, last opened time and a Revoke button. Links that never expire always appear here.

People who open a share link need no account.

### 5.5 Settings

- **Agents:** one row per agent, showing how it connects (MCP connector or web API), how it wakes up (webhook, email or scheduled check-in), the last wake-up and whether it was delivered, and which boards it can reach. A "Technical details" disclosure holds addresses and signing information. When an agent's webhook needs a key it can't pass on, the agent sends only the address (`connect_wakeup` with `needs_key`), and home, boards and Settings ask the owner to paste the key once. The owner can also set up or edit a webhook by hand: an https address, the key, and optionally one header of their own. Keys and header values are never shown again. Saving sends a test wake-up and keeps the webhook only if its service answers. For an agent whose product Tack knows, the webhook sheets offer "Use this for all my Grok Bot agents", and the other agents of that product show "Through Roky's webhook". Each card names the agent's product and, until the agent finishes onboarding with the person, how far it got ("Set up: 3 of 5"). Below the list: a prompt to paste into any agent to connect it.
- **Sharing and links**, **Sign-in and passkeys**, **Domain**, **Storage** (with a clear note when R2 needs turning on), **Updates**.

### 5.6 First run

1. The person asks their agent to install Tack.
2. The agent deploys it and sends the person a one-time sign-in link.
3. The person opens it and saves a passkey. That's the only account step.
4. The agent connects itself and calls `onboard`, which walks the person through a few plain questions suited to the agent's product: what to call it, how it hears about their answers, a Welcome board, Tack on their phone, and whether new bots join too.
5. Tack opens on an empty Home that explains what will appear and suggests a first thing to ask the agent for.

### 5.7 Visual design

- **Look:** crisp monochrome. Black, white and greys, with one blue used only to mean "an agent is doing something right now". Semantic green, amber and red only for status.
- **Type:** Geist for all interface text; Geist Mono only for addresses, IDs and code. A tight scale; headings 600, body 400 to 500.
- **Surfaces:** white cards with a 1px outline that darkens on hover. Generous radius (14 to 16px on cards). No drop shadows except on floating sheets. No colored stripes on card edges, no labels stacked above headings, no grids of identical icon cards.
- **Motion:** 150 to 250ms, strong ease-out curves, a slight shrink on press, no entrance animations on page load. Everything respects reduced motion.
- **Themes:** light and dark, following the system by default, both designed rather than inverted. Settings has a Light, Dark or System switch, kept per browser.
- **Touch:** every control at least 44px on phones.
- **Browser details:** selection color, focus rings and numerals in tables are styled, not left at browser defaults.

### 5.8 Words

- **Tack** (capitalized) is the app. **A tack** (lowercase) is one thing on a board, and **to tack** is to put it there: "Grok tacked 3 things to Lisbon trip." Plural: tacks.
- Use "tack", "board", "share", "respond". Not "pin", "artifact", "canvas", "entity" or "payload".
- "Webhook" may appear in Settings, always with: "A small message Tack sends to your agent the moment you respond, so it can act right away."
- Errors say what happened and what to do next.

## 6. Tacks in depth

### 6.1 Freedom

A free-form tack is ordinary web code. It can use any colors, fonts, layout and libraries loaded from a CDN (charts, maps, 3D, slide frameworks), and include images, video, audio and data files. Tack never restyles a tack.

The limits are about safety only:

- The tack runs in a sandbox on a separate hostname, with no access to the owner's session or to the rest of Tack.
- No browser storage. Tacks use `tack.state` instead, which is shared and persistent.
- No server code in v1.
- Size limits: about 1.8 MB per file without R2; much larger with R2.

### 6.2 The runtime

Tack injects a small script into every free-form tack and exposes `window.tack`:

```js
await tack.ready()                      // viewer info and initial state are loaded
tack.viewer                             // "owner" or the share link's label
tack.interactive                        // false on view-only links
await tack.send("pick", { id: "lum" })  // a response: goes to the agent and may wake it
await tack.state.set({ done: ["passport"] })  // merge into shared, persistent state
await tack.state.set("note", null)      // delete a key
await tack.state.get()                  // the whole state, or .get("key")
tack.state.subscribe(render)            // fires when anyone, including the agent, changes state
tack.toast("Saved")                     // a small message in the viewer
```

HTML shortcuts that need no JavaScript:

```html
<button data-tack-send="approve" data-tack-data='{"id":42}'>Approve</button>
<form data-tack-form="feedback">…</form>
```

The sandboxed page talks to the viewer around it through `postMessage`. The viewer holds the owner's session or the share token and calls Tack's API. The page itself never holds a credential.

### 6.3 Helping agents make good tacks

None of these are required, and none limit what an agent can do:

- **The guide.** Returned by the `tack_guide` tool and served at `/agents.md`: how to make tacks that read well on phones, look considered, use the runtime, and ask for responses clearly.
- **A skill.** The same guidance packaged as an agent skill, for agents that load skills.
- **The starter kit.** An optional stylesheet at `/kit.css` with good defaults (type, spacing, tables, forms, light and dark) and CSS variables for colors and fonts.
- **Templates.** Starting points the agent can copy: tracker, poll, comparison, report, deck, dashboard.

### 6.4 Cards

- **Free-form tacks:** a screenshot taken with Cloudflare Browser Rendering whenever a tack's content changes, debounced so rapid edits produce one render. Stored with the version.
- **Agent card summary (optional):** a short line of text, and optionally a question with a label such as "Pick one". A tack with a question appears under Needs you until it gets a response or the agent clears it.
- **Built-in types:** drawn natively.
- **Fallback:** if rendering is unavailable or the daily free quota runs out, the card shows the title, kind and summary.

## 7. Architecture

```mermaid
flowchart LR
  subgraph Agents
    A1[MCP agent]
    A2[Web API agent]
  end
  subgraph Cloudflare account
    W[App Worker<br/>tack.example]
    C[Content Worker<br/>content.example]
    H[(Home object)]
    B1[(Board object)]
    B2[(Board object)]
    R[(R2, optional)]
    BR[Browser Rendering]
  end
  P[Owner and share viewers]
  A1 -- MCP --> W
  A2 -- REST --> W
  P -- pages, live updates --> W
  P -- sandboxed tack content --> C
  W --> H
  W --> B1 & B2
  C --> B1 & B2
  B1 & B2 --> R
  B1 -- thumbnails --> BR
  B1 -- webhooks, email --> Agents
```

### 7.1 Workers

- **App Worker** (`tack.<account>.workers.dev` or a custom domain): the owner interface, share viewer, MCP endpoint, web API, sign-in and setup.
- **Content Worker** (`tack-content.<account>.workers.dev` or a separate custom domain): serves tack files only. Every HTML response carries a sandbox Content Security Policy. Content URLs are signed and expire. It reaches the Board objects over a service binding.

Both deploy from this repo together.

### 7.2 Durable Objects

Durable Objects are small stateful servers with their own SQLite database, addressed by name, one copy worldwide, handling one request at a time. They can hold WebSocket connections and sleep while idle without being billed for that time, and they can set alarms.

- **Home object** (one per owner, named `home:<ownerId>`): list of boards with titles and counts for search, settings, agents and their credentials, share links and their lookups, passkeys and sessions.
- **Board object** (one per board, named `board:<ownerId>:<boardId>`): tacks, versions, file metadata, small files, state, responses, activity, card summaries, thumbnails, webhook and email delivery queue. It also holds live WebSocket connections for presence and updates.

Alarms in the Board object handle expiry, batching of wake-ups, delivery retries and thumbnail debouncing.

### 7.3 Storage

- Small files (under about 1.8 MB) live in the Board object's SQLite.
- Larger files go to R2 when an R2 bucket is bound. Without R2, larger uploads fail with a message explaining how to turn it on.
- Versions are kept until the tack is deleted. A version keeps references to unchanged files rather than copying them.

### 7.4 Live updates

The viewer opens a WebSocket to the Board object, which uses the hibernation API so idle connections cost nothing. It receives:

- `tack.updated` (new version, so reload that tack),
- `state.changed` (new shared state, passed to `tack.state.subscribe`),
- `status` (what the agent is doing),
- `presence` (who is here),
- `response.progress` (delivered, picked up, replied).

If the socket drops, the viewer falls back to polling until it reconnects.

## 8. Data model

Inside each Board object (SQLite):

```
board        (id, title, description, sections_json, created_at, updated_at, expires_at)
tacks         (id, section, position, kind, title, entry, version, status_text, status_at,
              card_summary, card_ask, card_ask_label, bot, created_by, created_at, updated_at,
              expires_at, archived_at)
versions     (tack_id, version, files_json, note, created_by, created_at, thumbnail_key)
blobs        (key, body)                        -- small files and thumbnails
state        (tack_id, key, value_json, updated_by, updated_at)
responses    (id, tack_id, type, data_json, from_viewer, created_at,
              delivered_at, picked_up_at, picked_up_by, reply_text, reply_at)
activity     (id, actor, verb, tack_id, detail, created_at)
deliveries   (id, agent_id, response_ids_json, method, status, attempts, next_at, last_error)
```

Inside the Home object:

```
boards       (id, title, tack_count, needs_you_count, updated_at, expires_at)
agents       (id, name, connects_via, credential_hash, oauth_client_id,
              wake_method, wake_target, wake_secret, wake_shared, platform, client_name,
              onboarding_json, board_scope_json, created_at, last_seen_at)
shares       (token_hash, board_id, tack_id, access, label, created_at, expires_at,
              last_opened_at, open_count, revoked_at)
passkeys     (id, public_key, sign_count, created_at)
sessions     (id_hash, created_at, expires_at, user_agent)
settings     (key, value_json)
```

Every key carries the owner ID, even though v1 has one owner, so more owners can be added later without moving data.

## 9. Agent interfaces

### 9.1 MCP

Remote MCP over Streamable HTTP at `/mcp`.

| Tool | Purpose |
|---|---|
| `onboard` | The setup walk-through for the agent's product: plain questions for the person, options with the exact calls for each answer, and the person's progress |
| `tack_guide` | The guide: kinds, runtime, design advice |
| `list_boards`, `create_board`, `update_board` | Boards and their sections: add, order, rename and delete |
| `tack` | Create a tack of any kind on a board (content or files, title, section, expiry, card summary or question) |
| `update_tack` | Replace content or files, change title, section, expiry or card |
| `edit_tack` | Find and replace inside a tack's files, for small changes that cost few tokens |
| `move_tack` | Put a tack in a section, before another tack, or on another board, keeping its history and share links |
| `get_tack`, `list_tacks` | Read tacks, versions and files |
| `set_status` | Show what the agent is doing on a tack or board ("Pulling reviews") |
| `read_responses` | Responses not yet picked up, optionally for one board or tack; marks them picked up |
| `reply` | Answer a response; the reply appears in the tack's loop |
| `get_state`, `set_state` | Read and write a tack's shared state |
| `share`, `unshare` | Create and revoke links |
| `import_file` | Fetch a file from a URL into a `file` tack |
| `archive`, `delete` | Archive or delete a tack or board |

When an agent makes a new tack (`tack`, `import_file`), the result includes an **MCP Apps card**: a `ui://` resource that shows the title, board, a short summary and any question, with an Open button, inside the chat. Changes to a tack don't show a card, so an agent updating many tacks doesn't fill the chat. Clients without MCP Apps get the link as text.

### 9.2 Web API

The same operations as plain HTTPS JSON endpoints under `/api/v1`, described by an OpenAPI document at `/openapi.json`. For agents whose connectors do not speak MCP, or agents that can only make web requests.

### 9.3 Discovery

- `/agents.md`: setup and usage instructions written for agents. This is what the "connect another agent" prompt points to.
- `/llms.txt`: a short index for language models.
- `/.well-known/poppy.json`: a Personal Agent Protocol discovery file pointing to the MCP endpoint and web API, so agents that support that protocol can find Tack on their own.

### 9.4 Authentication

- **OAuth 2.1 with PKCE** for agents that support it, with the server advertising its sign-in details so clients can discover them. The owner approves each agent once.
- **Per-agent API keys** for agents that do not support OAuth. They are sent in the `Authorization` header and stored hashed. Each one can be revoked on its own.
- No tokens in URLs.
- Every action is recorded with the agent that took it, which is what the Activity rail shows.

## 10. Waking agents up

When someone responds on a tack, Tack tries to wake the agent responsible for that board.

| Method | How | Cost | Typical agents |
|---|---|---|---|
| **Webhook** | A signed HTTP POST to a URL the agent registered, for example a Grok Bot routine trigger | Free | Grok Bot, Dots, OpenClaw, automation tools |
| **Email** | A short email to the agent's inbox | Free for an inbox verified once in Cloudflare Email Routing; any address needs Workers Paid | Agents with their own inbox |
| **Check-in** | The agent calls `read_responses` on its own schedule | Free | Agents that cannot be woken from outside |
| **None** | The person tells the agent in chat | Free | Anything |

Rules:

- **Batching.** Responses within 20 seconds go out as one wake-up.
- **The message works with or without its body.** Each wake-up reads like "2 new responses on Lisbon trip. Call read_responses." Some agents receive only the fact that they were triggered, not the content.
- **Signing.** Webhooks follow the Standard Webhooks format, with an HMAC signature, ID and timestamp, and also carry a GitHub-style X-Hub-Signature-256. A key the owner pasted is the signing secret and also goes out as Authorization: Bearer. Any header the receiving service requires is added.
- **Retries.** With backoff for up to 24 hours. Every attempt is logged and visible in Settings.
- **Routing.** Each board can name the agent that should be woken. The default is the agent that made the board.
- **Sharing.** One agent's webhook can wake all the agents of its product that have no webhook of their own, so a person with several Grok Bot bots pastes one key, not one per bot. An agent's own webhook comes first, and an agent that asked not to be woken isn't. Each wake-up names the agent it's for (`for_agent`) and, when it goes through another agent's webhook, says to pass it on.
- **Bots.** When several bots share one connection, each passes its own name as `bot` on boards and tacks. Cards say "by Scout", and wake-ups about those tacks say they're for Scout.
- **Setup.** The agent registers its own wake-up method during onboarding (`connect_wakeup`), so the person never configures it by hand. The one exception is a key the agent can't pass on: the person pastes it once.

## 11. Security

1. **Separate origin for tack content.** Tacks are served from their own hostname. On `workers.dev`, each account's subdomain counts as its own site, because `workers.dev` is on the Public Suffix List. The app and content hostnames are therefore different origins on the same site. Documented recommendation: put content on a separate registered domain for full separation.
2. **Sandbox.** Tack documents carry `Content-Security-Policy: sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads`, which gives them no origin at all. The viewer's iframe uses the same sandbox.
3. **Signed, expiring content URLs.** The viewer receives content URLs signed for one tack version and valid for a short time, and refreshes them as needed. A copied inner URL stops working.
4. **No credentials in tacks.** Tacks reach Tack only through the viewer's message bridge, which checks the sender and enforces the link's access level.
5. **Owner sign-in with passkeys.** First sign-in uses a one-time link from the installing agent; no other agent can make one. The link opens a page with a Sign in button, and only pressing it spends the link, so link previews in chat apps can't use it up. Session cookies are `__Host-` prefixed, HttpOnly, Secure and SameSite=Lax. State-changing requests check the Origin header.
6. **Agents:** OAuth or hashed per-agent keys, as in 9.4. Every agent has full access to every board. Limiting an agent to certain boards is not built yet.
7. **Share links:** 128 random bits, stored hashed, scoped to a board or tack, with access level and expiry, revocable, and rate limited.
8. **Signed webhooks**, as in section 10.
9. **Optional Cloudflare Access** in front of the app hostname, for owners who want another layer.
10. **Limits** on request sizes, response payloads (64 KB), and tacks and files per board.

## 12. Setup and updates

### 12.1 Agent-led install

`AGENTS.md` in this repo, also served at `/agents.md`, is the install script for agents. An agent follows one of these paths:

1. **Cloudflare API**, for agents with a Cloudflare connector or an API token:
   - check the account;
   - upload the prebuilt bundles from the latest GitHub release for both Workers, with their Durable Object bindings and migrations;
   - turn on the `workers.dev` hostnames;
   - set the secrets.
   No command line is needed.
2. **CLI**, for agents with a shell: `cf` or `wrangler deploy` from a clone of the repo.

Then, for both paths, the agent:

- sends the owner a one-time sign-in link;
- adds Tack to itself as a connector (MCP or web API);
- registers its wake-up method;
- tacks a welcome board.

### 12.2 Deploy button

For people who prefer to click: a Deploy to Cloudflare button in the README.

### 12.3 Custom domains

Optional. Settings and the docs explain how to:

- attach a domain to the app;
- attach a second, separate domain to content;
- why the second one matters.

Buying domains through Cloudflare Registrar is the documented path.

### 12.4 Updates

Settings shows when a new release is available. The owner can ask their agent to update, using the same install path, or press Update, which uses a stored, limited Cloudflare API token if the owner chose to save one at install.

## 13. Cost

For one person on Cloudflare's free plan:

| Piece | Free allowance | Enough? |
|---|---|---|
| Workers | 100,000 requests a day | Easily |
| Durable Objects (SQLite) | 100,000 requests a day; storage cap differs between Cloudflare docs (1 GB vs 5 GB) | Easily |
| Browser Rendering | 10 browser minutes a day | Roughly 150 or more thumbnails a day |
| Webhooks | Included in Workers | Yes |
| Email to a verified inbox | Included | Yes |

Optional extras, each labeled in the UI:

| Extra | Needs | Unlocks |
|---|---|---|
| Workers Paid | $5 a month | Server code in apps (Dynamic Workers), email to any address, AI calls from tacks, more rendering time |
| R2 | A card on file; 10 GB free | Large files and video |
| Domain | About $10 to $20 a year | Your own address and stronger content isolation |

## 14. Room for more people later

v1 has one owner, but:

- every Durable Object name and row includes an owner ID;
- authentication produces a principal (`owner`, `agent` or `share`, plus an owner ID) that the rest of the code uses instead of assuming a single person;
- boards keep their own access list, which in v1 holds only the owner.

Adding accounts later means:

- a directory of owners;
- one Home object per owner;
- board members.

No existing data needs to move.

## 15. Roadmap

**v1**

- Everything in sections 4 to 13.

**Next**

- Server code in apps with Dynamic Workers, which needs Workers Paid. This unlocks secret keys, calling APIs that block browsers, schedules without the agent, and receiving calls from other services.
- `tack.ai()` in tacks via Workers AI (Workers Paid).
- Export a tack or board to PDF or PNG with Browser Rendering.
- Freeform canvas view of a board on desktop.
- Templates gallery.
- Comments tacked to a spot on a tack.

**Later**

- Several people and teams.
- Cloudflare Stream for long video.
- Public, indexable pages with a custom slug.
- Several agents collaborating on one board.

## 16. Open questions

1. **One-call install (a goal, not just a question).** Can a Cloudflare connector's `execute` tool deploy everything in one call: both Worker bundles, Durable Object bindings and migrations, the service binding, `workers.dev` hostnames and secrets? Things to find out early:
   - whether code inside `execute` can fetch the release bundle from GitHub itself, or whether the agent has to pass the bundle in;
   - the largest script `execute` accepts as input;
   - whether multipart Worker uploads work from inside `execute`.

   To keep this possible, the release ships as two small, self-contained bundles, and the install script stays a single, short, readable JavaScript function in `AGENTS.md`. If one call proves impossible, the fallback is a tiny bootstrap Worker that the agent uploads first, which then pulls and deploys the full release itself.
2. Grok Bot renders MCP Apps cards for custom connectors (confirmed 2026-12-05). A framed live preview loaded blank there, so the card shows no preview.
3. Whether Grok Bot routine webhooks pass the request body to the bot. The wake-up message is designed to work either way.
4. How much of Browser Rendering's free 10 minutes a typical board uses, and whether thumbnails should render at lower resolution on the free plan.
