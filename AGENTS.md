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
2. Get the install function. It is the `installTack` function and its `moduleForm` helper in [`scripts/install.cjs`](scripts/install.cjs). Each release also has a copy of `install.cjs`.
3. In **one** `execute` call, define `installTack` and `moduleForm`, define `request(method, path, body)` with your connector's API helper, and run:

   ```js
   const result = await installTack({
     accountId: "<account id>",
     request,
     releaseBase: "https://github.com/dhannusch/tack/releases/latest/download",
   });
   return result;
   ```

   `request` must send `body` as JSON when it is a plain object, and as multipart form data when it is a `FormData`. It returns the Cloudflare API's JSON envelope (`{ success, result, errors }`).

   The release base is `https://github.com/dhannusch/tack/releases/latest/download`. Each release has `tack.js`, `tack-content.js`, `manifest.json` and `install.cjs`.

   If code inside `execute` can't download files, fetch `tack.js` and `tack-content.js` from the release yourself and pass them as `appJs` and `contentJs`.

   On a fresh install, the function waits up to 90 seconds for Tack to answer. Pass `waitSeconds` to change that.
4. On a fresh install, the result includes `admin_key`. It's shown once. Keep it in your connector settings, not in chat.
5. The result also includes `sign_in_url`, a sign-in link for the person. If `sign_in_url` is null, Tack wasn't answering yet. Call `sign_in_link` once it answers.

If the account has no `workers.dev` subdomain yet, the function says so. Ask the person to open **Workers & Pages** in the Cloudflare dashboard once, which sets one up, then run it again.

## Path B: a shell

```bash
npm install
npm run build
CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... node scripts/install-node.mjs
```

It prints the same result as Path A, with `admin_key` and `sign_in_url`.

The token needs **Workers Scripts: Edit**. Wrangler also works: `npx wrangler deploy` and `npx wrangler deploy -c content/wrangler.jsonc`, then set `CONTENT_ORIGIN` to the content Worker's address (`https://tack-content.<subdomain>.workers.dev`) in the `vars` of `wrangler.jsonc` and run `npx wrangler deploy` again, then `npx wrangler secret put TACK_ADMIN_KEY`. Set `CONTENT_ORIGIN` in `wrangler.jsonc`, not in the dashboard, so later deploys keep it. Without it, Tack won't serve tack content.

## After installing

1. **Let the person in.** Send them `sign_in_url`. It works once and lasts 30 minutes. If it was null, wait for `https://tack.<subdomain>.workers.dev/health` to answer, then call `sign_in_link` and send them that link. New `workers.dev` addresses can take a few minutes to answer. Tell them they can add Tack to their phone's home screen. On iPhone the home-screen app signs in separately: they paste a fresh sign-in link into the box on its sign-in screen.
2. **Connect yourself.** Add a remote MCP server at `https://tack.<subdomain>.workers.dev/mcp` with the header `Authorization: Bearer <admin_key>`. If you can't use MCP, every tool is also `POST /api/v1/<tool>` with the same header. The operations are listed in `/openapi.json`.
3. **Set how Tack wakes you.** Call `connect_wakeup` with your name and either `method: "webhook"` and the URL of a trigger that starts a run for you, or `method: "checkin"` if you'll call `read_responses` on a schedule. If the trigger needs a key you can't pass on, add `needs_key: true` and send the person the link it returns, where they paste the key.
4. **Say hello.** Call `tack_guide`, then make a "Welcome" board with one page that shows what you can do with Tack, and send the person its link.

## Connecting with OAuth

An agent whose MCP client supports OAuth needs no key. Add the MCP server URL `https://tack.<subdomain>.workers.dev/mcp` with no header. The client opens a Tack page in the browser. The person signs in if they need to, and approves the agent there.

## Updating

Run the same install again. It replaces the code and keeps the person's boards, agents, links and secret.

**Keep the admin key somewhere that lasts**, such as your connector settings or saved memory, not a scratch file. You need it to update Tack and to make sign-in links.

### Checking for updates

If you can run tasks on a schedule, set up a weekly check:

1. Read the running version from `https://tack.<subdomain>.workers.dev/health` (`{"ok":true,"version":"0.1.0"}`).
2. Read the latest version from `https://github.com/dhannusch/tack/releases/latest/download/manifest.json` (its `version` field).
3. If they differ, tell the person a Tack update is ready, link the release notes at `https://github.com/dhannusch/tack/releases/latest`, and ask before updating. Don't update without their yes.

Asking first matters. An update replaces the code that holds the person's boards, so they should choose when it happens.

## Removing

Delete the `tack` and `tack-content` Workers in the Cloudflare dashboard. That deletes all boards. Ask the person first.
