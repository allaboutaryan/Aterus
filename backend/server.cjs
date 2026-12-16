'use strict';
// Public website and distribution API. Never accepts desktop credentials, session traffic,
// arbitrary fetch targets or project files. Desktop APIs stay on paired hosts.
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
// What the public is TOLD about is the PUBLISHED release and nothing else. The record of
// whatever is being built next lives in release/releases.json, outside the folder this server
// serves, so there is no address it can be asked for: a reader who found it would check a
// published download against an unbuilt build's hash and conclude the download was corrupt.
// /releases.json and /RELEASE-NOTES.md used to answer here, under X-Robots-Tag: noindex, with
// the build in progress inside them. They stopped being served, and for a while they 404ed.
// A 404 was true but not useful: the links are in released builds, in the docs and wherever
// anybody pasted them, and a reader who followed one learned nothing. Each now redirects to
// the published thing it was wanted for -- the release data this server already answers with,
// and the release notes on GitHub -- so no address describes an unbuilt build and none of them
// is a dead end. tests/backend.cjs pins it here, tests/pages.cjs pins the same two rules on
// Cloudflare Pages, and tests/site.cjs keeps both names out of every page.
const retired = new Map([
  ['releases.json', '/v1/releases'],
  ['RELEASE-NOTES.md', 'https://github.com/allaboutaryan/Aterus/releases'],
]);
const published = require('../dist/published.json');
const publicRoot = path.join(__dirname, '../dist');
// The site serves no binary. These names are the ones the released zips have had since 0.2.0,
// and links to them are in the README, the docs and wherever anybody has pasted them, so they
// keep working — as a redirect to the published release, which is the only build they can
// possibly reach.
const downloads = new Map(published.artifacts.map(artifact =>
  [artifact.file, published.downloads + artifact.file]));
// Only these published files are served; never expose repository or host files.
const assets = new Map([
  ...['index.html', 'start.html', 'install.html', 'guide.html', 'security.html', 'faq.html', 'claude-code-iphone.html',
    'codex-phone.html', 'approve-from-phone.html', 'continue-on-phone.html'].map(file => [file, 'text/html; charset=utf-8']),
  ['robots.txt', 'text/plain; charset=utf-8'],
  ['sitemap.xml', 'application/xml; charset=utf-8'],
  ['og-image.png', 'image/png'],
  // Each screenshot is named; nothing else under media/ is served. media/tile holds the small
  // copies the showcase wall loads; the full one is fetched only when a tile is opened.
  ...['media/mac-devices-light.webp', 'media/mac-devices-dark.webp', 'media/mac-new-session-light.webp',
    'media/mac-new-session-dark.webp', 'media/mac-session-light.webp', 'media/mac-session-dark.webp',
    'media/mac-sessions-light.webp', 'media/mac-sessions-dark.webp', 'media/mac-workspaces-light.webp',
    'media/mac-workspaces-dark.webp', 'media/phone-answer-bar-light.webp',
    'media/phone-answer-bar-dark.webp', 'media/phone-done-light.webp', 'media/phone-done-dark.webp',
    'media/phone-finish-setup-light.webp', 'media/phone-finish-setup-dark.webp',
    'media/phone-question-light.webp', 'media/phone-question-dark.webp',
    'media/phone-sessions-light.webp', 'media/phone-sessions-dark.webp',
    'media/setup-wizard-light.webp', 'media/setup-wizard-dark.webp',
    // The home page's own crops of the app, taken at 2x so they stay sharp where it draws them.
    'media/site-sessions-light.webp', 'media/site-sessions-dark.webp',
    'media/site-setup-light.webp', 'media/site-setup-dark.webp',
    'media/tile/site-sessions-light.webp', 'media/tile/site-sessions-dark.webp',
    'media/tile/site-setup-light.webp', 'media/tile/site-setup-dark.webp',
    'media/tile/mac-devices-light.webp', 'media/tile/mac-devices-dark.webp',
    'media/tile/mac-new-session-light.webp', 'media/tile/mac-new-session-dark.webp',
    'media/tile/mac-session-light.webp', 'media/tile/mac-session-dark.webp',
    'media/tile/mac-sessions-light.webp', 'media/tile/mac-sessions-dark.webp',
    'media/tile/mac-workspaces-light.webp', 'media/tile/mac-workspaces-dark.webp',
    'media/tile/phone-answer-bar-light.webp', 'media/tile/phone-answer-bar-dark.webp',
    'media/tile/phone-done-light.webp', 'media/tile/phone-done-dark.webp',
    'media/tile/phone-finish-setup-light.webp', 'media/tile/phone-finish-setup-dark.webp',
    'media/tile/phone-question-light.webp', 'media/tile/phone-question-dark.webp',
    'media/tile/phone-sessions-light.webp', 'media/tile/phone-sessions-dark.webp',
    'media/tile/setup-wizard-light.webp', 'media/tile/setup-wizard-dark.webp'].map(file => [file, 'image/webp']),
  ...['tokens.css', 'style.css'].map(file => [file, 'text/css; charset=utf-8']),
  // The one font, served from this origin. The CSP allows default-src 'self' and nothing
  // else, so no page can reach a font on anybody's CDN. OFL.txt travels with it.
  ['fonts/roboto-flex-latin.woff2', 'font/woff2'],
  ['fonts/OFL.txt', 'text/plain; charset=utf-8'],
  ...['theme.js', 'connect.js', 'install.js', 'start.js', 'copy.js', 'faq.js', 'sw.js'].map(file => [file, 'text/javascript; charset=utf-8']),
  ['manifest.webmanifest', 'application/manifest+json'],
  ['icon.svg', 'image/svg+xml'],
  ...['icon-180.png', 'icon-192.png', 'icon-512.png'].map(file => [file, 'image/png']),
  ['published.json', 'application/json; charset=utf-8'],
  ['CONNECT.md', 'text/plain; charset=utf-8']
]);
// Where this origin now sends people. Unset, the server is the website, which is what it is
// in every test and on a developer's machine. Set (ATERUS_REDIRECT_TO on the Render service),
// the origin keeps answering for every link anybody ever pasted, and answers 301 to the same
// path on the new one. The two exceptions below are what makes that redirect reachable at all.
// A service worker can only be replaced by another service worker, so /sw.js has to be served
// rather than redirected; see backend/retired-sw.js for what it does.
const retiredWorker = path.join(__dirname, 'retired-sw.js');

function createServer(options = {}) {
  const movedTo = String(options.movedTo ?? process.env.ATERUS_REDIRECT_TO ?? '').replace(/\/+$/, '');
  return http.createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    // These responses contain public constants only; no cookie authentication.
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    let code = 200, body;
    if (movedTo && ['GET', 'HEAD'].includes(req.method)) {
      const mark = req.url.indexOf('?');
      const rawPath = mark < 0 ? req.url : req.url.slice(0, mark);
      // This origin has to keep answering for itself on two addresses. /healthz is what Render's
      // own health check and the uptime monitor ask for, and a redirect there reads as a service
      // that is down. /sw.js is below.
      if (req.url === '/healthz') {
        const health = JSON.stringify({status: 'ok', service: 'aterus-public-api', relay: false});
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Length', Buffer.byteLength(health));
        res.setHeader('Cache-Control', 'no-store');
        res.writeHead(200);
        res.end(req.method === 'HEAD' ? undefined : health);
        return;
      }
      if (rawPath === '/sw.js') {
        // Never cached: a browser that kept this would keep the worker it is meant to retire.
        try {
          const worker = await fs.readFile(retiredWorker);
          res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
          res.setHeader('Content-Length', worker.length);
          res.setHeader('Cache-Control', 'no-store');
          res.setHeader('Service-Worker-Allowed', '/');
          res.writeHead(200);
          res.end(req.method === 'HEAD' ? undefined : worker);
          return;
        } catch (error) {
          res.writeHead(500); res.end(JSON.stringify({error: 'File unavailable'}));
          return;
        }
      }
      // Everything else goes to the same path on the new origin, query and all. The path is
      // taken from the request as it arrived and never decoded, so nothing can be smuggled
      // into the Location header; a path that is not plainly absolute goes to the home page.
      const safe = rawPath.startsWith('/') && !rawPath.startsWith('//') && !/[\r\n<>"\\]/.test(req.url);
      res.setHeader('Location', movedTo + (safe ? req.url : '/'));
      res.setHeader('Cache-Control', 'no-cache');
      res.writeHead(301); res.end();
      return;
    }
    if (!['GET', 'HEAD'].includes(req.method)) {
      code = 405; res.setHeader('Allow', 'GET, HEAD'); body = {error: 'Method not allowed'};
    } else if (req.url === '/healthz') {
      body = {status: 'ok', service: 'aterus-public-api', relay: false};
    } else if (req.url === '/v1/releases') {
      body = published;
    } else {
      // The raw path is matched before anything is decoded: no '..', no percent-escapes, no
      // scheme-relative '//'. Only the exact names in the allowlist are served.
      const mark = req.url.indexOf('?');
      const rawPath = mark < 0 ? req.url : req.url.slice(0, mark);
      const unsafe = !rawPath.startsWith('/') || rawPath.startsWith('//') || /%|\.\./.test(rawPath);
      const file = rawPath === '/' ? 'index.html' : rawPath.slice(1);
      if (!unsafe && retired.has(file)) {
        // 302 for the same reason the downloads are: what these answer with moves on every
        // release, and a browser that cached the hop permanently would be stuck on one.
        res.setHeader('Location', retired.get(file));
        res.setHeader('X-Robots-Tag', 'noindex');
        res.writeHead(302); res.end();
        return;
      }
      if (!unsafe && downloads.has(file)) {
        // 302, not 301: the destination changes with every release, and a browser that cached
        // this permanently would be stuck on one.
        res.setHeader('Location', downloads.get(file));
        res.setHeader('X-Robots-Tag', 'noindex');
        res.writeHead(302); res.end();
        return;
      }
      if (!unsafe && mark >= 0 && assets.has(file) && file.endsWith('.html')) {
        // A page address with a query (a share or campaign link) goes to the clean address; the
        // query is never echoed and never reaches a file.
        res.setHeader('Location', rawPath);
        res.writeHead(301); res.end();
        return;
      }
      if (!unsafe && mark < 0 && assets.has(file)) {
        try {
          const handle = await fs.open(path.join(publicRoot, file), 'r');
          const stat = await handle.stat();
          res.setHeader('Content-Type', assets.get(file));
          res.setHeader('Content-Length', stat.size);
          res.setHeader('Cache-Control', 'no-cache');
          res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests");
          // Documents are not pages: search engines should not index them.
          if (/\.(md|json)$/.test(file)) res.setHeader('X-Robots-Tag', 'noindex');
          // Images change only with a new build; pages, styles and scripts are always revalidated.
          if (/\.(png|webp|svg)$/.test(file)) res.setHeader('Cache-Control', 'public, max-age=86400');
          if (/\.woff2$/.test(file)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          if (req.method === 'HEAD') {
            await handle.close();
            res.writeHead(200); res.end();
          } else {
            handle.createReadStream().on('error', () => res.destroy()).pipe(res);
          }
          return;
        } catch (error) {
          code = error.code === 'ENOENT' ? 404 : 500;
          body = {error: code === 404 ? 'Not found' : 'File unavailable'};
        }
      } else {
        code = 404; body = {error: 'Not found'};
      }
    }
    res.writeHead(code);
    res.end(req.method === 'HEAD' ? undefined : JSON.stringify(body));
  });
}
if (require.main === module) {
  const server = createServer();
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  server.listen(Number(process.env.PORT || 10000), '0.0.0.0', () => console.log('Aterus public API listening'));
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => server.close());
}
module.exports = {createServer};
