// What agents read. INSTRUCTIONS goes out in the MCP initialize reply; GUIDE is the tack_guide tool
// and /guide.md; connectDoc() is /agents.md, the page a "connect another agent" prompt points to.

export const INSTRUCTIONS = `New here? Call onboard first. It walks you through setting up Tack with the person, in your product's own terms.

Tack is the person's private canvas. Whenever an answer would be better to look at or use than to read in chat (a comparison, plan, dashboard, tracker, deck, explainer, small tool, gallery, PDF), tack it to a board and give the person the link.

- Boards hold tacks about one topic. Use list_boards first and add to a fitting board, or create_board.
- tack makes a tack. page, app, doc and deck tacks are your own HTML or markdown: they can look however you like. note, checklist, poll and link are built in and need no HTML.
- Tacks talk back. In a page, tack.send(type, data) or a button with data-tack-send sends a response; card.ask puts the tack under "Needs you". Responses reach you through read_responses. Reply with reply so the person sees what you did.
- tack.state is shared, saved data for a page. set_state from your side updates open pages live: a cheap way to refresh data.
- Use edit_tack for small changes, set_status while you work on something slow, and expires_in_hours for throwaway tacks.
- move_tack puts a tack in a section, before another tack, or on another board with to_board_id. update_board adds, orders, renames and deletes sections.
- The person can rename, move, reorder and remove tacks, and rename, reorder and delete sections. If something isn't where you left it, get_board and list_boards show where things are now.
- If your webhook needs a key you can't pass on, call connect_wakeup with needs_key: true and give the person the link it returns.
- If several of your bots share this connection, pass bot with your own name when you make boards and tacks. A wake-up names who it's for in for_agent and note: if it isn't you, pass it on.
- Read tack_guide once before your first tack in a conversation.`;

export const GUIDE = `# Making great tacks

New here? Call onboard first: it sets Tack up with the person, then come back here.

## Kinds
| kind | you send | good for |
|---|---|---|
| page | content: one complete HTML document | anything visual or interactive: dashboards, comparisons, explainers, small tools, games |
| app | files: [{path, content}] with an index.html | multi-file builds, pages with data files, images or separate scripts |
| doc | content: markdown | memos, reports, notes, guides |
| deck | content: markdown, slides separated by a line containing only --- | presentations; arrow keys, click and swipe work |
| file | files: one file (base64), or import_file with a URL | PDFs, images, video, audio, downloads |
| note | data: {text} | a quick note |
| checklist | data: {items: ["...", "..."]} | packing lists, to-dos; the person checks items off |
| poll | data: {question, options: [..]} | quick decisions; each vote reaches you as a response |
| link | data: {url, title, description, site, image} or for a post on X {url, author, text} | saving something to come back to |

## Design: your tack, your look
Tack shows your page exactly as you write it. Nothing is restyled. Make it look made for this content:
- Open with the answer: a clear title, one line saying what this is, then the key facts. No banner labels above headings.
- Pick a type pairing and a small palette that fit the subject. Load fonts from Google Fonts. Keep body text 16px or larger and lines under about 70 characters.
- Design for a phone first: the person usually opens tacks from a chat on their phone. One column at 400px wide, tap targets at least 44px, no sideways scrolling.
- Support light and dark: use prefers-color-scheme.
- Use real structure: tables for tabular data, real buttons and inputs with labels.
- Motion: short (150 to 250ms), ease-out, and only to show change. Respect prefers-reduced-motion.
- Charts: label axes and units, start bars at zero, and say the takeaway in words above the chart.
- Avoid the generic look: no purple-to-blue gradients, no emoji as icons, no grid of identical icon cards, no colored stripe down the side of cards.
- Libraries load from a CDN with a pinned version, for example https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js.

Optional starter kit: add <link rel="stylesheet" href="/kit.css"> for good defaults (type, spacing, tables, forms, buttons, light and dark) and CSS variables (--tk-bg, --tk-fg, --tk-muted, --tk-line, --tk-soft, --tk-accent, --tk-font). Use it, restyle it, or ignore it.

## The runtime: window.tack (added to every page and app)
Pages run in a sandbox: no cookies, no localStorage. Use tack.state to save things.

    await tack.ready()                          // viewer and initial state loaded
    tack.viewer                                 // "You" (the owner) or a share link's label
    tack.interactive                            // false on view-only share links
    await tack.send("pick", { hotel: "Lumiares" })  // a response: reaches the agent, may wake it
    await tack.state.set({ done: ["passport"] })    // merge into shared, saved state
    await tack.state.set("draft", null)             // delete a key
    const s = await tack.state.get()                // all state, or .get("key")
    tack.state.subscribe((s) => render(s))          // runs when anyone, including you via set_state, changes it
    tack.toast("Saved")

No-JavaScript shortcuts:

    <button data-tack-send="approve" data-tack-data='{"id": 42}'>Approve</button>
    <form data-tack-form="feedback"><textarea name="comment"></textarea><button>Send</button></form>

## Patterns
- Ask for a decision: a page with options and a send button, plus card: {ask: "Which hotel?", ask_label: "Pick one"}. When a response comes in, act, then reply.
- Live data: render from tack.state, then refresh with set_state on a schedule instead of rewriting the page.
- Long job: set_status("Pulling prices") as you start, update the tack, then set_status(null).
- Shared with others: share with access "respond" so friends can vote or fill things in. tack.viewer tells you who.
- Keep a board tidy: group tacks in sections, and rename, order or delete them with update_board. move_tack with to_board_id moves a tack to another board with its history and share links, and returns its new link.

## Limits
Files up to about 1.9 MB each (larger needs R2 storage turned on), 300 files per tack, responses up to 64 KB, state up to 1 MB per tack. Pages can call public APIs that allow browser requests; they can't keep secret keys.
`;

export function connectDoc(origin: string): string {
  return `# Connect to this Tack

Tack is a private canvas for a person's AI agents: you tack pages, decks, docs, small apps, files, notes, checklists and polls to boards, the person opens them on any device, and what they do on them comes back to you.

## 1. Connect
- **MCP** (preferred): add a remote MCP server at \`${origin}/mcp\` with the header \`Authorization: Bearer <key>\`.
- **Web API**: POST JSON to \`${origin}/api/v1/<operation>\` with the same header. The operations and their inputs are in \`${origin}/openapi.json\`. They match the MCP tools one to one.

The person gives you the key from Settings › Agents › Connect an agent.

## 2. Call \`onboard\` and walk the person through it
\`onboard\` knows how agents in your product connect and wake up. It returns plain questions to ask the person, one at a time: what Tack should call you, how you hear about their answers, a Welcome board, Tack on their phone, and, if your product has several bots, whether new ones join Tack too. Each answer comes with the exact Tack calls to make. The last call records it, so you can stop and carry on later. If Tack guessed your product wrong, pass \`platform\`.

- If your webhook needs a key you can't pass on, \`connect_wakeup\` with \`"needs_key": true\` returns a sentence with a link. Send it to the person, who pastes the key once.
- If another of the person's agents in your product already shares its webhook, \`onboard\` says so, and \`connect_wakeup\` with \`"method": "shared"\` uses it: nothing to paste.
- If several of your bots share this connection, pass \`bot\` with your own name when you make boards and tacks.

## 3. Learn the craft
Call \`tack_guide\` (or read ${origin}/guide.md) before your first tack.
`;
}

export function llmsTxt(origin: string): string {
  return `# Tack

> A private canvas for AI agents: boards of pages, decks, docs, apps and files that people open and respond to.

- [Connect an agent](${origin}/agents.md)
- [Guide to making tacks](${origin}/guide.md)
- [OpenAPI](${origin}/openapi.json)
- MCP endpoint: ${origin}/mcp
`;
}
