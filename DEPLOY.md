# Deploy Aterus: GitHub → Render

The main address is https://aterus.onrender.com. One Free Render service serves the public website, PWA launcher, desktop downloads, release metadata and health endpoint. Nothing else is needed. The website does **not** host local agents or relay private sessions. Users still pair directly to their own computer's authenticated HTTPS address. A secure multi-user relay remains separate, unfinished work.

## Render website and API

1. Connect the GitHub repository to Render and create a Blueprint from `render.yaml`.
2. The requested service name is `aterus` (free plan). Accept no paid upgrade or purchase. Render chooses the final unique hostname; `aterus.onrender.com` is a preference, not reserved.
3. Verify `https://aterus.onrender.com/`, `/install.html`, `/security.html`, `/faq.html`, the four guide pages, `/robots.txt`, `/sitemap.xml` and `/og-image.png` open, `/healthz` returns status `ok`, and `/v1/releases` returns development release metadata. `/api/sessions` must return 404. Check the manifest, service worker, icons and both ZIP downloads.
4. After pushing changes to GitHub, check that Render deploys the latest main commit. For repositories connected by public URL without GitHub app access, use Manual Deploy → Deploy latest commit when automatic deployment is unavailable.

No database, credentials, account tokens or desktop files belong in this public service. Render restarts do not affect agents running on a user's computer.

## Removed: optional Vercel frontend

Aterus (formerly also set up for an optional Vercel frontend) now deploys only to Render. `vercel.json`, `.openai/hosting.json` and `scripts/connect-backend.cjs` have been removed. Render serves the website, downloads and release API from one service, so no other host is needed.

## UptimeRobot: 5-minute HTTP check

The monitor **Aterus · health check** has been created for `https://aterus.onrender.com/healthz`, every **5 minutes**, using the existing account email alert contact. Manage it at https://dashboard.uptimerobot.com/monitors/804523163. To reproduce monitoring in another account, use an HTTP/S monitor with certificate validation enabled. Use the UptimeRobot dashboard, or privately set `UPTIMEROBOT_API_KEY` in your terminal and run:

```sh
python3 scripts/setup-monitor.py https://ACTUAL-HOST.onrender.com
```

The script reuses an exact existing HTTP monitor, does not duplicate it, prints no key and makes no purchases. It does not enable a paused existing monitor or change its interval; review the returned status/interval in that case. No monitor has been created until the provider confirms it. Check the account's alert contacts in UptimeRobot to receive downtime alerts.

Incoming HTTP traffic can prevent Render's idle timer from expiring, but monitors are not an availability guarantee. Free service restarts, cold starts, bandwidth/instance-hour limits and network outages still apply. Do not store persistent state on the free service filesystem.

## Search engine verification

Google Search Console and Bing Webmaster Tools both prove ownership with a meta tag in the home
page's `<head>`. `dist/index.html` carries a comment that marks where those tags go:

```html
<!-- search-engine verification: one meta tag per line below this comment, nothing else. See DEPLOY.md. -->
<meta name="google-site-verification" content="PUBLIC_TOKEN_FROM_SEARCH_CONSOLE">
<meta name="msvalidate.01" content="PUBLIC_TOKEN_FROM_BING">
```

Rules, enforced by `tests/site.cjs`:

- Only `google-site-verification` and `msvalidate.01` are accepted; any other name fails the test.
- Only on `dist/index.html`. The other pages must not carry a verification tag.
- The token must match `[A-Za-z0-9_-]{20,100}`: a public token, never a secret, a URL or markup.
- One tag per search engine.

The token is public, but it comes from the owner's account, so it is never guessed. Take it from the
**HTML tag** method in Search Console, or **HTML meta tag** in Bing, paste it in, run `node tests/site.cjs`,
and deploy before pressing **Verify**. Bing can also import a verified Search Console property, which
skips its tag entirely.

## iPhone / Android PWA checks

- iPhone: open the main Render link in Safari → Share → Add to Home Screen → Add. Open the icon and check standalone launch. For terminal control, also install the **paired host's** PWA on its HTTPS origin.
- Android: Chrome install prompt when offered, or browser menu → Install / Add to Home Screen.
- Check 320px, 390px and landscape layouts, safe areas, keyboard-open controls, and network reconnect on actual hardware. These physical checks remain unverified.
- The offline launcher caches only public static assets. Downloads, query URLs, API responses and external-host traffic are excluded. An update requires the user's Reload action.

## Deployment records

Render Free service: https://dashboard.render.com/web/srv-dbkeli8n74is73f9fmkg

Blueprint: https://dashboard.render.com/blueprint/exs-dbkel9ou01pc73derk0g

Never put credentials, private host files or user sessions in the public service. Publishing a change is complete only after the latest main commit is visibly live on Render.

## Official references

- https://render.com/docs/blueprint-spec
- https://render.com/docs/free
- https://uptimerobot.com/api/legacy/
