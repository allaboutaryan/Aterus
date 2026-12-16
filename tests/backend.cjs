const {test} = require('node:test');
const http = require('node:http');
const assert = require('node:assert/strict');
const {createServer} = require('../backend/server.cjs');
test('public API has health/release data, no private agent endpoints', async () => {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  try {
    const health = await fetch(origin + '/healthz');
    assert.equal(health.status, 200);
    assert.equal((await health.json()).relay, false);
    assert.equal(health.headers.get('cache-control'), 'no-store');
    // The public API describes the published release, never whatever is being built next.
    const published = require('../dist/published.json');
    const releases = await (await fetch(origin + '/v1/releases')).json();
    assert.equal(releases.version, published.version);
    assert.equal(releases.tag, 'v' + published.version);
    assert.notEqual(releases.version, require('fs').readFileSync(require('path').join(__dirname, '..', 'host', 'VERSION'), 'utf8').trim(),
      'this check is only meaningful while a newer version is being built; update it on release day');
    assert.equal((await fetch(origin + '/api/sessions')).status, 404);
    assert.equal((await fetch(origin + '/healthz', {method:'POST',body:'private'})).status,405);
    assert.equal((await fetch(origin + '/healthz?token=secret')).status,404);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
test('Render serves the website, install assets and downloads without exposing private paths', async () => {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  try {
    const home = await fetch(origin + '/');
    assert.equal(home.status, 200);
    assert.match(home.headers.get('content-type'), /text\/html/);
    assert.match(home.headers.get('content-security-policy'), /script-src 'self'/);
    assert.match(await home.text(), /Your agents run on your Mac/);
    const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests";
    assert.equal(home.headers.get('content-security-policy'), CSP, 'the site CSP is unchanged');
    for (const [file, type] of [['install.html', /text\/html/], ['guide.html', /text\/html/], ['security.html', /text\/html/], ['tokens.css', /text\/css/], ['theme.js', /text\/javascript/]]) {
      const response = await fetch(origin + '/' + file);
      assert.equal(response.status, 200, file);
      assert.match(response.headers.get('content-type'), type, file);
      assert.equal(response.headers.get('content-security-policy'), CSP, file + ' has the same CSP');
      assert.ok((await response.arrayBuffer()).byteLength, file);
    }
    for (const file of ['index.html', 'style.css', 'connect.js', 'install.js', 'copy.js', 'faq.js', 'sw.js', 'manifest.webmanifest', 'icon.svg', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'CONNECT.md']) {
      const response = await fetch(origin + '/' + file);
      assert.equal(response.status, 200, file);
      assert.ok((await response.arrayBuffer()).byteLength, file);
    }
    // The search and guide pages, the crawler files and the share image, each with its own type and the same CSP.
    for (const [file, type] of [['faq.html', 'text/html; charset=utf-8'], ['claude-code-iphone.html', 'text/html; charset=utf-8'],
      ['codex-phone.html', 'text/html; charset=utf-8'], ['approve-from-phone.html', 'text/html; charset=utf-8'],
      ['continue-on-phone.html', 'text/html; charset=utf-8'], ['robots.txt', 'text/plain; charset=utf-8'],
      ['sitemap.xml', 'application/xml; charset=utf-8'], ['og-image.png', 'image/png'], ['media/phone-question-light.webp', 'image/webp'],
      ['media/tile/phone-question-light.webp', 'image/webp'], ['media/mac-devices-dark.webp', 'image/webp']]) {
      const response = await fetch(origin + '/' + file);
      assert.equal(response.status, 200, file);
      assert.equal(response.headers.get('content-type'), type, file);
      assert.equal(response.headers.get('content-security-policy'), CSP, file + ' has the same CSP');
      assert.ok((await response.arrayBuffer()).byteLength, file);
    }
    // Only listed media files are served; nothing else under media/ or outside it. fetch() would
    // normalise '..' before sending, so these paths go out raw.
    const raw = path => new Promise((resolve, reject) => http.get({host: '127.0.0.1', port: server.address().port, path}, response => {
      let body = ''; response.on('data', chunk => { body += chunk; }); response.on('end', () => resolve({status: response.statusCode, headers: response.headers, body}));
    }).on('error', reject));
    for (const target of ['/media/', '/media/../package.json', '/media/%2e%2e/package.json', '/media/missing.webp', '/docs/media/og-image.png', '/media/tile/', '/media/tile/missing.webp',
      '//media/phone-sessions-light.webp', '/media/phone-sessions-light.WEBP', '/og-image.png/', '/media/phone-sessions-light.webp?x=1', '/%2e%2e/package.json'])
      assert.equal((await raw(target)).status, 404, target);
    // A page address with a query goes to the clean address; the query is never echoed.
    for (const [target, clean] of [['/?utm_source=x', '/'], ['/?token=private', '/'], ['/install.html?ref=hn&token=private', '/install.html'], ['/faq.html?fbclid=1', '/faq.html']]) {
      const moved = await raw(target);
      assert.equal(moved.status, 301, target);
      assert.equal(moved.headers.location, clean, target);
      assert.doesNotMatch(JSON.stringify(moved.headers) + moved.body, /utm_source|private|fbclid/, target + ' echoes nothing');
    }
    // Documents and downloads are not indexed; images may be cached for a day, pages never.
    // These two used to answer here with the build in progress inside them, under
    // X-Robots-Tag: noindex. They live in release/ now, outside what this server serves, so
    // their contents are gone from the site -- but the addresses are in released builds, in
    // the docs and wherever anybody pasted them, so each redirects to the published thing it
    // was wanted for instead of being a dead end. 302, never 301: what they land on moves with
    // every release. tests/pages.cjs checks Cloudflare Pages answers both identically.
    const retired = {'/RELEASE-NOTES.md': 'https://github.com/allaboutaryan/Aterus/releases',
      '/releases.json': '/v1/releases'};
    for (const [gone, target] of Object.entries(retired)) {
      const response = await fetch(origin + gone, {redirect: 'manual'});
      assert.equal(response.status, 302, gone + ' redirects rather than 404ing');
      assert.equal(response.headers.get('location'), target, gone + ' lands on the published thing');
      assert.equal(response.headers.get('x-robots-tag'), 'noindex', gone + ' stays out of search results');
    }
    // The contents stay gone: what a reader lands on is the published release, never the build
    // in progress that used to sit at these addresses.
    const landed = await (await fetch(origin + '/v1/releases')).json();
    assert.equal(landed.version, require('../dist/published.json').version,
      '/releases.json lands on the published release');
    assert.equal((await fetch(origin + '/published.json')).headers.get('x-robots-tag'), 'noindex');
    assert.equal((await fetch(origin + '/faq.html')).headers.get('x-robots-tag'), null);
    assert.equal((await fetch(origin + '/og-image.png')).headers.get('cache-control'), 'public, max-age=86400');
    assert.equal((await fetch(origin + '/faq.html')).headers.get('cache-control'), 'no-cache');
    // The site serves no binary. The old download addresses are in the README, the docs and
    // wherever anybody has pasted them, so they still answer — with a redirect to the published
    // release, which is the only build they can reach.
    const publishedBase = require('../dist/published.json').downloads;
    for (const file of ['Aterus-host.zip', 'Aterus-mac-arm64.zip']) {
      const sent = await fetch(origin + '/' + file, {redirect: 'manual'});
      assert.equal(sent.status, 302, file + ' redirects rather than being served');
      assert.equal(sent.headers.get('location'), publishedBase + file);
      assert.equal(sent.headers.get('x-robots-tag'), 'noindex');
      assert.ok(!sent.headers.get('content-type')?.includes('zip'), 'no zip leaves this server');
      const head = await fetch(origin + '/' + file, {method: 'HEAD', redirect: 'manual'});
      assert.equal(head.status, 302, 'HEAD redirects too');
    }
    for (const target of ['/.git/config', '/host/aterus.py', '/backend/server.cjs', '/%2e%2e%2fpackage.json', '/missing.js', '/install', '/security', '/install.html/', '/style.css?token=private',
      '/node_modules/@playwright/test/package.json', '/e2e/aterus.spec.mjs', '/playwright.config.mjs', '/.npmrc']) {
      assert.equal((await fetch(origin + target)).status, 404, target);
    }
    assert.equal((await fetch(origin + '/', {method: 'POST', body: 'private'})).status, 405);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

// After the move the Render origin stops being the website and becomes the thing that keeps
// every old link working. Two rules make that true for a real visitor rather than only for
// curl: every path answers 301 to the same path on the new origin, and /sw.js is served, never
// redirected, because a browser that already installed the old service worker is reading from
// its cache and a redirect is exactly what it would not see.
test('the retired origin redirects every path and still hands out the kill-switch worker', async () => {
  const moved = 'https://aterus.pages.dev';
  const server = createServer({movedTo: moved + '/'});
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  try {
    for (const [path, expected] of [
      ['/', '/'],
      ['/faq.html', '/faq.html'],
      ['/v1/releases', '/v1/releases'],
      ['/style.css', '/style.css'],
      ['/media/site-sessions-light.webp', '/media/site-sessions-light.webp'],
      ['/Aterus-mac-arm64.zip', '/Aterus-mac-arm64.zip'],
      ['/index.html?utm_source=paste', '/index.html?utm_source=paste'],
      ['/whatever-never-existed', '/whatever-never-existed'],
    ]) {
      const sent = await fetch(origin + path, {redirect: 'manual'});
      assert.equal(sent.status, 301, path + ' is moved permanently');
      assert.equal(sent.headers.get('location'), moved + expected, path + ' keeps its path');
    }
    // Two addresses this origin still answers for itself. A redirect on /healthz reads as a
    // service that is down, to Render's own check and to the uptime monitor alike.
    const health = await fetch(origin + '/healthz', {redirect: 'manual'});
    assert.equal(health.status, 200, '/healthz still answers on the retired origin');
    assert.equal(health.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await health.json(), {status: 'ok', service: 'aterus-public-api', relay: false});
    assert.equal((await fetch(origin + '/healthz?utm=x', {redirect: 'manual'})).status, 301,
      'and only at that exact address');
    // Nothing can be smuggled into Location: an address that is not plainly absolute on this
    // origin goes to the home page of the new one rather than anywhere a request asked for.
    for (const path of ['//evil.example/', '//evil.example/faq.html']) {
      const sent = await fetch(origin + path, {redirect: 'manual'});
      assert.equal(sent.headers.get('location'), moved + '/', path + ' cannot choose the destination');
    }
    // The one address that is answered rather than redirected, and never cached.
    const worker = await fetch(origin + '/sw.js', {redirect: 'manual'});
    assert.equal(worker.status, 200, '/sw.js is served, not redirected');
    assert.match(worker.headers.get('content-type'), /javascript/);
    assert.equal(worker.headers.get('cache-control'), 'no-store');
    const source = await worker.text();
    for (const must of ['skipWaiting', 'caches.delete', 'registration.unregister', 'client.navigate'])
      assert.ok(source.includes(must), 'the kill switch ' + must + 's');
    assert.ok(!/addEventListener\('fetch'/.test(source), 'and answers no request from a cache of its own');
    // Not a page, so nothing indexes it, and a POST is still refused.
    assert.equal((await fetch(origin + '/', {method: 'POST', body: 'private'})).status, 405);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
