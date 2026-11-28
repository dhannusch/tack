# Installing Tack (for agents)

You are installing Tack for a person, on their own Cloudflare account. They may not be technical: do the work, ask them only for approvals, and explain what you're doing in plain words. Don't show them keys or code unless they ask.

Tack runs entirely on Cloudflare's free plan. Nothing here needs a credit card.

## What gets created

| Thing | Name | Why |
|---|---|---|
| Worker | `tack` | The app: boards, sign-in, the MCP server and web API. Holds two Durable Object classes, `Home` and `Board`. |
| Worker | `tack-content` | Serves tack content on its own address, so pages agents make can never reach the person's session. |
| Secret | `TACK_ADMIN_KEY` | Your key as the installing agent. It also signs content links. |

Addresses: `https://tack.<subdomain>.workers.dev` and `https://tack-content.<subdomain>.workers.dev`.

## Path A: a Cloudflare connector (no command line)

Use this if you have a Cloudflare connector with a tool that runs JavaScript against the Cloudflare API (often called `execute`).

1. Confirm the account with the connector (for example its `whoami` tool). If the person has more than one account, ask which to use.
2. Get the install function: the source of [`scripts/install.cjs`](scripts/install.cjs), the `installTack` function and its `moduleForm` helper.
3. In **one** `execute` call, define `installTack` and `moduleForm`, define `request(method, path, body)` with your connector's API helper, and run:

   ```js
   const result = await installTack({
     accountId: "<account id>",
     request,
     releaseBase: "https://github.com/<owner>/tack/releases/latest/download",
   });
   return result;
   ```

   `request` must send `body` as JSON when it is a plain object, and as multipart form data when it is a `FormData`. It returns the Cloudflare API's JSON envelope (`{ success, result, errors }`).

   If code inside `execute` can't download files, fetch `tack.js` and `tack-content.js` from the release yourself and pass them as `appJs` and `contentJs`.
4. The result includes `admin_key` on a fresh install. It's shown once. Keep it in your connector settings, not in chat.

If the account has no `workers.dev` subdomain yet, the function says so. Ask the person to open **Workers & Pages** in the Cloudflare dashboard once, which sets one up, then run it again.

## Path B: a shell

```bash
npm install
npm run build
CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... node scripts/install-node.mjs
```

The token needs **Workers Scripts: Edit**. Wrangler also works: `npx wrangler deploy` and `npx wrangler deploy -c content/wrangler.jsonc`, then set `CONTENT_ORIGIN` and `npx wrangler secret put TACK_ADMIN_KEY`.

## After installing

New `workers.dev` addresses can take a minute or two to answer. Then:

1. **Connect yourself.** Add a remote MCP server at `https://tack.<subdomain>.workers.dev/mcp` with the header `Authorization: Bearer <admin_key>`. If you can't use MCP, every tool is also `POST /api/v1/<tool>` with the same header (see `/openapi.json`).
2. **Set how Tack wakes you.** Call `connect_wakeup` with your name and either `method: "webhook"` and the URL of a trigger that starts a run for you, or `method: "checkin"` if you'll call `read_responses` on a schedule.
3. **Let the person in.** Call `sign_in_link` and send them the link. It works once and lasts 30 minutes.
4. **Say hello.** Call `tack_guide`, then make a "Welcome" board with one page that shows what you can do with Tack, and send the person its link.

## Updating

Run the same install again. It replaces the code and keeps the person's boards, agents, links and secret.

## Removing

Delete the `tack` and `tack-content` Workers in the Cloudflare dashboard. That deletes all boards. Ask the person first.
