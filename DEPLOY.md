# Deploy Aterus: GitHub → Cloudflare Pages

The main address is https://aterus.pages.dev. Cloudflare Pages serves `dist/` as static files: the public website, the PWA launcher, release metadata and the health endpoint. Downloads are not hosted here at all — every one of them redirects to the GitHub release named in `dist/published.json`. The website does **not** host local agents or relay private sessions. Users still pair directly to their own computer's authenticated HTTPS address. A secure multi-user relay remains separate, unfinished work.

Free plan only. Nothing here needs a paid feature, and nothing here should ever be upgraded to one.

## What makes the static site behave like the Node server

`backend/server.cjs` sets the headers, serves the two JSON endpoints and redirects the old download addresses. Pages has no server, so those three jobs are done by files that `scripts/pages-files.cjs` writes from the same source:

| File | What it carries |
| --- | --- |
| `dist/_headers` | Every header `backend/server.cjs` sets: CSP, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `X-Robots-Tag` and the cache rules |
| `dist/_redirects` | The old download addresses, pointed at the published GitHub release |
| `dist/healthz` | The same JSON the server answers with |
| `dist/v1/releases` | The same published-release metadata the server answers with |

Run `node scripts/pages-files.cjs` after any change to `backend/server.cjs` or `dist/published.json`, and commit what it writes. `tests/pages.cjs` starts the real server and compares it with these files address by address, so a drift between them fails `npm test` rather than reaching the web.

## Publish to Cloudflare Pages

1. `npm test` and `bash scripts/check-security.sh` are green, the tree is clean and no rebase is in progress.
2. `node scripts/pages-files.cjs`, and commit any change.
3. `npx wrangler pages deploy dist --project-name aterus`. Free plan; accept no upgrade and add no card.
4. Verify on `https://aterus.pages.dev`: all ten pages open, `/healthz` returns status `ok`, `/v1/releases` returns the **published** release, `/robots.txt`, `/sitemap.xml`, `/og-image.png` and the manifest load, the Download buttons land on the GitHub release, and the response headers match the table above. `/api/sessions` must 404.

## Render: redirect only

The Render service stays up, and it only sends people to the new address.

1. Keep it deployed, so every old link keeps working: it answers `301` to the same path on `https://aterus.pages.dev`.
2. It must keep serving `/sw.js` itself, never a redirect. Visitors who loaded the old site have a service worker installed that answers from its own cache, and would never see the redirect. The `sw.js` on the Render origin is a kill switch: it clears its caches, unregisters itself and reloads the open pages, which is how those visitors reach Pages at all.
3. Do not flip Render to the redirect until Pages is verified live. Doing it in the other order takes the site down.

No database, credentials, account tokens or desktop files belong in either public service.

## Removed: optional Vercel frontend

Aterus was formerly also set up for an optional Vercel frontend. `vercel.json`, `.openai/hosting.json` and `scripts/connect-backend.cjs` have been removed. The website, the release metadata and the health endpoint are static files, so Cloudflare Pages serves all of them and no other host is needed.

## UptimeRobot: 5-minute HTTP check

The monitor **Aterus · health check** watches `https://aterus.onrender.com/healthz`, every **5 minutes**. It still points at the Render origin, deliberately: that origin is what has to keep answering for every old link to keep working. Point a second monitor at `https://aterus.pages.dev/healthz` to watch the new address, using the existing account email alert contact. Manage it at https://dashboard.uptimerobot.com/monitors/804523163. To reproduce monitoring in another account, use an HTTP/S monitor with certificate validation enabled. Use the UptimeRobot dashboard, or privately set `UPTIMEROBOT_API_KEY` in your terminal and run:

```sh
python3 scripts/setup-monitor.py https://ACTUAL-HOST.onrender.com
```

The script reuses an exact existing HTTP monitor, does not duplicate it, prints no key and makes no purchases. It does not enable a paused existing monitor or change its interval; review the returned status/interval in that case. No monitor has been created until the provider confirms it. Check the account's alert contacts in UptimeRobot to receive downtime alerts.

Incoming HTTP traffic can prevent Render's idle timer from expiring, but monitors are not an availability guarantee. Free service restarts, cold starts, bandwidth/instance-hour limits and network outages still apply. Do not store persistent state on the free service filesystem.

## iPhone / Android PWA checks

- iPhone: open https://aterus.pages.dev in Safari → Share → Add to Home Screen → Add. Open the icon and check standalone launch. For terminal control, also install the **paired host's** PWA on its HTTPS origin.
- Android: Chrome install prompt when offered, or browser menu → Install / Add to Home Screen.
- Check 320px, 390px and landscape layouts, safe areas, keyboard-open controls, and network reconnect on actual hardware. These physical checks remain unverified.
- The offline launcher caches only public static assets. Downloads, query URLs, API responses and external-host traffic are excluded. An update requires the user's Reload action.

## Deployment records

Render Free service: https://dashboard.render.com/web/srv-dbkeli8n74is73f9fmkg

Blueprint: https://dashboard.render.com/blueprint/exs-dbkel9ou01pc73derk0g

Cloudflare Pages project: `aterus` (free plan), deployed with `npx wrangler pages deploy dist --project-name aterus`.

Never put credentials, private host files or user sessions in either public service. Publishing a change is complete only after the latest main commit is visibly live on Pages.

## Official references

- https://developers.cloudflare.com/pages/configuration/headers/
- https://developers.cloudflare.com/pages/configuration/redirects/
- https://render.com/docs/blueprint-spec
- https://render.com/docs/free
- https://uptimerobot.com/api/legacy/
