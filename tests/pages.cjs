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
// The two documents that used to be served from dist/ and are not any more. They redirect
// rather than 404 so a link in a released build still reaches the published thing it wanted.
// Named here once: the rules below check this exact map, so a third outward redirect, or a
// change of destination, has to be written down here before any test will accept it.
const RETIRED = new Map([
  ['/releases.json', '/v1/releases'],
  ['/RELEASE-NOTES.md', 'https://github.com/allaboutaryan/Aterus/releases'],
]);
const read = name => fs.readFileSync(path.join(DIST, ...name.split('/')), 'utf8');

// A small reader for the Pages _headers format: a path on its own line, then indented
// "Name: value" lines under it, and "! Name" to drop what an earlier rule set. Pages applies
// every rule that matches and appends the values it finds, so without a detach one header name
// arrives twice: measured on the live site, /healthz came back carrying both the /* policy and
// its own, and the font carried "no-cache" in front of its year of cache. The lines of a rule
// are kept in the order they are written, because a detach only drops what came before it.
function parseHeaders(text) {
  const rules = [];
  let current = null;
  for (const raw of text.split('\n')) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    if (!/^\s/.test(raw)) {
      current = {match: raw.trim(), lines: []};
      rules.push(current);
      continue;
    }
    const line = raw.trim();
    assert(current, `_headers: "${line}" comes before any path`);
    if (line.startsWith('!')) {
      const name = line.slice(1).trim().toLowerCase();
      assert.match(name, /^[a-z-]+$/, `_headers: "${line}" is not ! Name`);
      current.lines.push({name, detach: true});
      continue;
    }
    const at = line.indexOf(':');
    assert.notEqual(at, -1, `_headers: "${line}" is not Name: value`);
    current.lines.push({name: line.slice(0, at).trim().toLowerCase(), value: line.slice(at + 1).trim()});
  }
  return rules;
}

// Pages wildcards: * stands for any run of characters, including slashes.
const matches = (pattern, url) =>
  new RegExp('^' + pattern.split('*').map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$').test(url);

function applied(rules, url) {
  const out = {};
  for (const rule of rules) {
    if (!matches(rule.match, url)) continue;
    for (const line of rule.lines) {
      if (line.detach) delete out[line.name];
      else (out[line.name] ??= []).push(line.value);
    }
  }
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
        const values = want[name] ?? [];
        assert(values.includes(sent),
          `${url}: ${name} differs between Render and Pages — Render sends ${JSON.stringify(sent)}, ` +
          `Pages sends ${JSON.stringify(values)}`);
      }
    }
    assert(applied(rules, '/')['content-security-policy'].includes(
      (await fetch(origin + '/')).headers.get('content-security-policy')), '/: CSP differs');
  } finally { await new Promise(resolve => server.close(resolve)); }
});

// Two policies are not twice the safety: a browser enforces both, so the pair that /* and a
// JSON rule used to produce was stricter than either, but it is also a header nobody wrote on
// purpose, and the same appending turned the font's year of cache into "no-cache, ...,
// immutable", which is no cache at all. One address, one answer per header.
test('every address gets one policy and one cache rule, not two', () => {
  const rules = parseHeaders(read('_headers'));
  const SAMPLES = ['/', '/index.html', '/install.html', '/style.css', '/theme.js', '/sw.js',
    '/media/site-sessions-light.webp', '/media/tile/site-setup-dark.webp', '/og-image.png',
    '/icon.svg', '/fonts/roboto-flex-latin.woff2', '/published.json', '/CONNECT.md',
    '/robots.txt', '/sitemap.xml', '/manifest.webmanifest', '/healthz', '/v1/releases'];
  for (const url of SAMPLES) {
    const sent = applied(rules, url);
    for (const name of ['content-security-policy', 'cache-control']) {
      assert.equal((sent[name] ?? []).length, 1,
        `${url}: ${name} is sent ${JSON.stringify(sent[name])} — one rule has to detach the other`);
    }
  }
  // And the one each of them keeps is the one written for it.
  for (const url of ['/healthz', '/v1/releases']) {
    assert.deepEqual(applied(rules, url)['content-security-policy'], [pages.API_CSP]);
    assert.deepEqual(applied(rules, url)['cache-control'], ['no-store']);
  }
  assert.deepEqual(applied(rules, '/fonts/roboto-flex-latin.woff2')['cache-control'],
    ['public, max-age=31536000, immutable']);
  assert.deepEqual(applied(rules, '/index.html')['content-security-policy'], [pages.ASSET_CSP]);
});

// What the rules above say should happen, measured where it actually happens. Off by default
// because it needs the network and a deployment; run it against a preview before the site is
// published, and against the site afterwards:
//     ATERUS_LIVE_ORIGIN=https://aterus.pages.dev node --test tests/pages.cjs
const LIVE = process.env.ATERUS_LIVE_ORIGIN;
test('the live site sends one of each header, not two', {
  skip: LIVE ? false : 'set ATERUS_LIVE_ORIGIN to a deployed origin to check it',
}, async () => {
  // fetch joins repeated headers with ", ", so a second policy shows up inside the value.
  const once = (response, name) => {
    const value = response.headers.get(name);
    assert(value !== null, `${name} is missing`);
    return value;
  };
  for (const [url, csp, cache] of [
    ['/healthz', pages.API_CSP, 'no-store'],
    ['/v1/releases', pages.API_CSP, 'no-store'],
    ['/index.html', pages.ASSET_CSP, 'no-cache'],
    ['/fonts/roboto-flex-latin.woff2', pages.ASSET_CSP, 'public, max-age=31536000, immutable'],
    ['/media/site-sessions-light.webp', pages.ASSET_CSP, 'public, max-age=86400'],
  ]) {
    const response = await fetch(LIVE + url, {redirect: 'manual'});
    assert.equal(response.status, 200, `${url} answers`);
    assert.equal(once(response, 'content-security-policy'), csp, `${url}: one policy, the right one`);
    assert.equal(once(response, 'cache-control'), cache, `${url}: one cache rule, the right one`);
  }
});

test('_redirects points the released zip names at the published release', async () => {
  // The 200 rules that keep the .html addresses stay on this site; the redirects are the ones
  // that leave it, and there must be exactly one per published artifact.
  const lines = read('_redirects').split('\n')
    .filter(line => line.trim() && !line.startsWith('#'))
    .filter(line => !line.trim().split(/\s+/)[1].startsWith('/'))
    // The retired documents leave this site too, and are checked against RETIRED below.
    .filter(line => !RETIRED.has(line.trim().split(/\s+/)[0]));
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

test('the two retired documents redirect the same way on both hosts', async () => {
  // The point of this file is that Cloudflare Pages and backend/server.cjs cannot drift. These
  // two addresses 404ed on both for one release; now they redirect on both, and the rules have
  // to agree character for character or a reader gets one answer from the live site and another
  // from the origin behind it.
  for (const gone of RETIRED.keys()) {
    assert.ok(!fs.existsSync(path.join(DIST, gone.slice(1))),
      'dist' + gone + ' describes the build in progress and is still not served; it lives in release/');
  }
  const rules = new Map(read('_redirects').split('\n')
    .filter(line => line.trim() && !line.startsWith('#'))
    .map(line => line.trim().split(/\s+/))
    .filter(([from]) => RETIRED.has(from))
    .map(([from, to, code]) => [from, {to, code}]));
  assert.deepEqual([...rules.keys()].sort(), [...RETIRED.keys()].sort(),
    '_redirects answers every retired document, and no others');
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  try {
    for (const [from, to] of RETIRED) {
      assert.equal(rules.get(from).code, '302', from + ': never a permanent redirect');
      assert.equal(rules.get(from).to, to, from + ': Pages points where RETIRED says');
      const live = await fetch(origin + from, {redirect: 'manual'});
      assert.equal(live.status, 302, 'the server redirects ' + from);
      assert.equal(live.headers.get('location'), to, from + ': Render and Pages disagree');
      assert.equal(live.headers.get('x-robots-tag'), 'noindex', from + ' stays out of search results');
    }
    // The destination has to be worth arriving at: /v1/releases answers with the PUBLISHED
    // release, which is the whole reason a redirect beats the 404 it replaced.
    const landed = await fetch(origin + RETIRED.get('/releases.json'));
    const body = await landed.json();
    assert.equal(landed.status, 200, '/v1/releases answers');
    assert.equal(body.version, JSON.parse(read('published.json')).version,
      '/releases.json now lands on the published release, not the build in progress');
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
  // _redirects may point outward, but only at the release host. Everything else must stay on
  // this site, which is what the 200 rules that keep the .html addresses do.
  for (const line of read('_redirects').split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    const [from, to, code] = line.trim().split(/\s+/);
    assert.match(from, /^\//, `${from}: a rule must start at an address on this site`);
    if (to.startsWith('/')) {
      if (RETIRED.has(from)) {
        assert.equal(code, '302', `${from}: a retired document redirects, and never permanently`);
        assert.equal(to, RETIRED.get(from), `${from} points somewhere RETIRED does not name`);
        continue;
      }
      assert.equal(code, '200', `${from}: a rule that stays here serves the file, it does not redirect`);
      continue;
    }
    assert.match(to, /^https:\/\/github\.com\/allaboutaryan\/Aterus\//,
      'a redirect leaves this site for somewhere other than the release host');
  }
});
