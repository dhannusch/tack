# Platform profiles

Tack works with agents in many products. Each product connects and wakes up in its own way, so Tack keeps one profile per product in [`src/platforms.ts`](../src/platforms.ts). The `onboard` tool reads the profile to ask the person the right questions in that product's own words.

Some profiles are mostly guesses. If you use one of these products, a pull request that corrects its profile helps everyone who uses it.

## What a profile holds

| Field | What it is |
|---|---|
| `name` | The product's name as people know it, such as Grok Bot. |
| `detect` | Lowercase pieces of the MCP client's name or title that mean this product. The first profile that matches wins. |
| `connects` | `mcp`, `api` or both, the usual way first. |
| `setup` | How to connect Tack, in the product's own words. `{mcp}` and `{api}` become the Tack's addresses. |
| `wake.webhook`, `wake.checkin` | Whether something outside can start the agent, and whether it can run on a schedule. Each has `can` (yes, no or unknown), a `confidence` and `how`, the steps in the product's terms. |
| `webhook_needs_key` | Set when the product's webhook needs a key only the person can copy. Onboarding then has the agent send `needs_key`, and the person pastes the key in Tack. |
| `has_shared_memory`, `has_multiple_bots` | `true`, `false` or `null` for unknown. When both can be true, onboarding offers to make every new bot join Tack. |
| `notes` | Limits and caveats worth telling the agent. |
| `sources` | Links that back the profile up. |

Confidence means:

- `confirmed`: someone saw it work on a real Tack.
- `reported`: a source says so, but nobody has checked it on Tack.
- `unknown`: nobody knows yet. Onboarding tells the agent to check its own abilities and ask the person.

## Fixing a profile

1. Change the fields you know about. Move a `can` from `unknown` to `yes` or `no`, and raise `confidence` only as far as you can back it up.
2. Write `how` and `setup` as steps the agent can follow, using the product's own names for menus and buttons.
3. Add a source link. Say in the pull request what you checked and how.
4. Remove a `// TODO:` once nothing it mentions is unknown.

## Adding a product

1. Add an id to `PlatformId` and a profile to `PLATFORMS`.
2. Pick `detect` strings that match what the product sends as its MCP client name, and that no other product's name contains.
3. If you're unsure of something, mark it `unknown` with a `// TODO:`. A clear unknown is better than a wrong guess.

## Checking your change

```bash
npm run typecheck
npm run dev
npm run smoke -- http://127.0.0.1:8787 <key from .dev.vars>
```

To see what an agent in that product gets, call `onboard` with `platform` set to its id.
