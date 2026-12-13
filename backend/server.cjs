'use strict';
// Public website and distribution API. Never accepts desktop credentials, session traffic,
// arbitrary fetch targets or project files. Desktop APIs stay on paired hosts.
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
// What the public is told about is the PUBLISHED release and nothing else. dist/releases.json
// describes whatever is being built next; it is not served, and nothing here reads it.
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
  ...['theme.js', 'connect.js', 'install.js', 'start.js', 'showcase.js', 'demo.js', 'copy.js', 'sw.js'].map(file => [file, 'text/javascript; charset=utf-8']),
  ['manifest.webmanifest', 'application/manifest+json'],
  ['icon.svg', 'image/svg+xml'],
  ...['icon-180.png', 'icon-192.png', 'icon-512.png'].map(file => [file, 'image/png']),
  ...['releases.json', 'published.json'].map(file => [file, 'application/json; charset=utf-8']),
  ...['CONNECT.md', 'RELEASE-NOTES.md'].map(file => [file, 'text/plain; charset=utf-8'])
]);
function createServer() {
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
