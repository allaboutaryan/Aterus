// Cloudflare Pages serves the same dist/ that backend/server.cjs does, so it has to answer the
// same way: the same security headers, the same cache rules, the same two JSON endpoints and the
// same download redirects. Pages gets that from static files instead of code, and a static file
// cannot notice when the code beside it changes. This test is what notices.
//
// It does two separate things:
//   1. Re-derives dist/_headers, dist/_redirects, dist/healthz and dist/v1/releases from
//      scripts/pages-files.cjs and fails if what is committed differs.
//   2. Starts the real server and, for a representative address of every kind, compares the
//      header it sends against the header dist/_headers would apply.
const {test} = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {createServer} = require('../backend/server.cjs');
const pages = require('../scripts/pages-files.cjs');

const DIST = path.join(__dirname, '..', 'dist');
const read = name => fs.readFileSync(path.join(DIST, ...name.split('/')), 'utf8');

// A small reader for the Pages _headers format: a path on its own line, then indented
// "Name: value" lines under it. Rules are applied in order and a later match wins, which is how
// Pages resolves one header name being set by more than one rule.
function parseHeaders(text) {
  const rules = [];
  let current = null;
  for (const raw of text.split('\n')) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    if (/^\s/.test(raw)) {
      const at = raw.indexOf(':');
      assert.notEqual(at, -1, `_headers: "${raw.trim()}" is not Name: value`);
      assert(current, `_headers: "${raw.trim()}" comes before any path`);
      current.headers[raw.slice(0, at).trim().toLowerCase()] = raw.slice(at + 1).trim();
    } else {
      current = {match: raw.trim(), headers: {}};
      rules.push(current);
    }
  }
  return rules;
}

// Pages wildcards: * stands for any run of characters, including slashes.
const matches = (pattern, url) =>
  new RegExp('^' + pattern.split('*').map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$').test(url);

function applied(rules, url) {
  const out = {};
  for (const rule of rules) if (matches(rule.match, url)) Object.assign(out, rule.headers);
  return out;
}

test('the committed Pages files are what scripts/pages-files.cjs produces', () => {
  for (const [name, body] of pages.files()) {
    assert.equal(read(name), body, `dist/${name} is stale — run: node scripts/pages-files.cjs`);
  }
});

test('healthz and v1/releases hold the same JSON the server answers with', async () => {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  try {
    for (const route of ['/healthz', '/v1/releases']) {
      const live = await (await fetch(origin + route)).text();
      assert.equal(read(route.slice(1)), live, `dist${route} must equal what the server answers`);
      JSON.parse(read(route.slice(1)));
    }
    // The file under v1/ describes the published release, never the one being built next.
    assert.equal(JSON.parse(read('v1/releases')).version, JSON.parse(read('published.json')).version);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('_headers sends what backend/server.cjs sends, address kind by address kind', async () => {
  const rules = parseHeaders(read('_headers'));
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  // Content-Length and Content-Type come from the file itself on Pages, so they are not compared
  // here; everything that is a policy decision is.
  const CHECKED = ['content-security-policy', 'x-content-type-options', 'referrer-policy',
    'permissions-policy', 'cache-control', 'x-robots-tag'];
  // One address of each kind the server treats differently.
  const SAMPLES = ['/index.html', '/style.css', '/tokens.css', '/theme.js', '/sw.js',
    '/media/site-sessions-light.webp', '/media/tile/site-setup-dark.webp', '/og-image.png',
    '/icon.svg', '/fonts/roboto-flex-latin.woff2', '/published.json', '/CONNECT.md',
    '/robots.txt', '/sitemap.xml', '/manifest.webmanifest', '/healthz', '/v1/releases'];
  try {
    for (const url of SAMPLES) {
      const response = await fetch(origin + url);
      assert.equal(response.status, 200, `the server serves ${url}`);
      const want = applied(rules, url);
      for (const name of CHECKED) {
        const sent = response.headers.get(name);
        if (sent === null) continue; // the server sets nothing here, so Pages adding nothing is right
        assert.equal(want[name], sent, `${url}: ${name} differs between Render and Pages`);
      }
    }
    assert.equal(applied(rules, '/')['content-security-policy'],
      (await fetch(origin + '/')).headers.get('content-security-policy'), '/: CSP differs');
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('_redirects points the released zip names at the published release', async () => {
  const lines = read('_redirects').split('\n').filter(line => line.trim() && !line.startsWith('#'));
  const published = JSON.parse(read('published.json'));
  assert.equal(lines.length, published.artifacts.length, 'one redirect per published artifact');
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  try {
    for (const line of lines) {
      const [from, to, code] = line.trim().split(/\s+/);
      assert.equal(code, '302', `${from}: a permanent redirect would pin a browser to one release`);
      assert(to.startsWith(published.downloads), `${from} must point into the published release`);
      const live = await fetch(origin + from, {redirect: 'manual'});
      assert.equal(live.status, 302, `the server redirects ${from}`);
      assert.equal(live.headers.get('location'), to, `${from}: Render and Pages disagree`);
    }
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('the Pages files never introduce a remote asset or loosen the policy', () => {
  const headers = read('_headers');
  assert.match(headers, /default-src 'self'/, 'pages keep the same-origin policy');
  assert.match(headers, /frame-ancestors 'none'/, 'pages cannot be framed');
  assert.doesNotMatch(headers, /unsafe-inline|unsafe-eval/, 'no inline or eval escape hatches');
  // An absolute address inside a policy would be a source a page is allowed to reach.
  for (const line of headers.split('\n')) {
    if (!/content-security-policy/i.test(line)) continue;
    assert.doesNotMatch(line, /https?:\/\//, 'the CSP names no outside origin');
  }
  // _redirects may point outward, but only at the release host.
  for (const line of read('_redirects').split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    assert.match(line.trim().split(/\s+/)[1], /^https:\/\/github\.com\/allaboutaryan\/Aterus\//,
      'a redirect leaves this site for somewhere other than the release host');
  }
});
