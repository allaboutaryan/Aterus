'use strict';
// Invariant 7: service workers cache only the public shell. Never API responses,
// credentials, terminals, project files, queries or other origins.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ORIGIN = 'https://aterus.example';
// `burst`: the most shell files this worker may ask for at once. The app's worker is served by
// the host on the owner's computer, which speaks HTTP/1.0 -- a connection per file, and only so
// many from one client at a time (http_server.Server.max_client_workers) -- so a worker
// installing beside a page that is still loading its own modules can cost that page a file. The
// website's worker is served by an ordinary web host that reuses connections, so it has no cap.
const WORKERS = [
  {file: path.join(__dirname, '../public/sw.js'), prefix: 'aterus-shell-', burst: 8},
  {file: path.join(__dirname, '../../dist/sw.js'), prefix: 'aterus-portal-'},
];

function load(file, existingKeys = []) {
  const handlers = {};
  const opened = [];
  const cached = [];
  const batches = [];
  const deleted = [];
  const self = {
    location: {origin: ORIGIN},
    addEventListener: (type, handler) => { handlers[type] = handler; },
    clients: {claim: async () => {}},
    skipWaiting() {},
  };
  const caches = {
    open: async name => { opened.push(name); return {addAll: async paths => { batches.push(paths.length); cached.push(...paths); }, put: async () => {}, match: async () => undefined}; },
    keys: async () => [...existingKeys, ...opened],
    delete: async key => { deleted.push(key); return true; },
    match: async () => undefined,
  };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), {self, caches, URL, Response: {error: () => 'error'}, fetch: async () => ({ok: true, clone() { return this; }})});
  return {handlers, opened, cached, deleted, batches};
}

const settle = promise => new Promise((resolve, reject) => promise.then(resolve, reject));

// Outbound links the shell may show. Everything else remote is rejected:
// no remote src, no remote <link href>, no remote url() or @import in CSS.
const OUTBOUND = ['https://aterus.pages.dev/', 'https://github.com/allaboutaryan/Aterus/issues'];
const REMOTE = /^(https?:)?\/\//i;

function cssFiles() {
  const dir = path.join(__dirname, '../public/css');
  return fs.readdirSync(dir).filter(name => name.endsWith('.css')).map(name => [name, fs.readFileSync(path.join(dir, name), 'utf8')]);
}

function remoteProblems(html, css) {
  const problems = [];
  for (const [tag, attrs] of [...html.matchAll(/<([a-z][a-z0-9-]*)\b([^>]*)>/gi)].map(m => [m[1].toLowerCase(), m[2]])) {
    for (const [, name, value] of attrs.matchAll(/\s([a-z-]+)\s*=\s*"([^"]*)"/gi)) {
      const attr = name.toLowerCase();
      if ((attr === 'src' || attr === 'srcset' || attr === 'poster' || attr === 'data') && REMOTE.test(value.trim())) problems.push(tag + ' ' + attr + '=' + value);
      if (attr !== 'href' || !REMOTE.test(value.trim())) continue;
      if (tag !== 'a') { problems.push(tag + ' href=' + value); continue; }
      if (!OUTBOUND.includes(value)) problems.push('link not allowlisted: ' + value);
      if (!/\starget="_blank"/.test(attrs)) problems.push('link without target="_blank": ' + value);
      if (!/\srel="noopener noreferrer"/.test(attrs)) problems.push('link without rel="noopener noreferrer": ' + value);
    }
  }
  for (const [file, text] of css) {
    for (const [, ref] of text.matchAll(/url\(\s*['"]?([^'")]+)/gi)) if (REMOTE.test(ref.trim())) problems.push(file + ' url(' + ref + ')');
    for (const [, ref] of text.matchAll(/@import\s+(?:url\()?\s*['"]?([^'");\s]+)/gi)) if (REMOTE.test(ref.trim())) problems.push(file + ' @import ' + ref);
  }
  return problems;
}

(async () => {
  for (const {file, prefix, burst} of WORKERS) {
    const label = path.relative(path.join(__dirname, '../..'), file);
    const worker = load(file);
    await settle(new Promise((resolve, reject) => worker.handlers.install({waitUntil: p => p.then(resolve, reject)})));
    const current = worker.opened[0];
    assert(current.startsWith(prefix), label + ' cache name uses its prefix');
    assert(worker.cached.length > 0, label + ' precaches its shell');
    if (burst && worker.cached.length > burst) {
      assert(Math.max(...worker.batches) <= burst,
        label + ' asks for ' + Math.max(...worker.batches) + ' shell files at once; at most ' + burst);
      assert(worker.batches.length > 1, label + ' precaches in one go rather than in batches');
    }
    for (const entry of worker.cached) {
      assert(entry.startsWith('/'), label + ' caches same-origin paths only: ' + entry);
      assert(!/^\/api(\/|$)/.test(entry), label + ' must not precache API paths: ' + entry);
      assert(!/stream/.test(entry), label + ' must not precache a live stream: ' + entry);
      assert(!/[?#]/.test(entry), label + ' must not precache queries or fragments: ' + entry);
      assert(!/\.zip$/i.test(entry), label + ' must not precache downloads: ' + entry);
    }

    const refused = [
      ['GET', ORIGIN + '/api/state'],
      ['GET', ORIGIN + '/api/output?id=s1&offset=0'],
      // Live output streams are never intercepted, so they are never cached either.
      ['GET', ORIGIN + '/api/output/stream?id=s1&offset=0'],
      ['GET', ORIGIN + '/api/output/stream'],
      ['GET', ORIGIN + '/api/file?id=s1&path=secret.txt'],
      ['GET', ORIGIN + '/api/preview?id=s1&path=secret.txt'],
      ['GET', ORIGIN + '/api/pairing/qr?code=ABCDEF012345'],
      ['GET', ORIGIN + '/?owner=private'],
      ['GET', ORIGIN + '/?pair=ABCDEF012345'],
      ['GET', 'https://other-host.example/'],
      ['GET', ORIGIN + '/Aterus-mac-arm64.zip'],
      ['POST', ORIGIN + '/'],
    ];
    for (const [method, url] of refused) {
      let answered = false;
      worker.handlers.fetch({request: {method, url}, respondWith() { answered = true; }, waitUntil() {}});
      assert.equal(answered, false, label + ' must not intercept ' + method + ' ' + url);
    }
    let shellAnswered = false;
    worker.handlers.fetch({request: {method: 'GET', url: ORIGIN + '/'}, respondWith() { shellAnswered = true; }, waitUntil() {}});
    assert(shellAnswered, label + ' serves the public shell');

    const stale = [prefix + 'v0', prefix + 'v4', 'unrelated-cache'];
    const upgraded = load(file, stale);
    await settle(new Promise((resolve, reject) => upgraded.handlers.install({waitUntil: p => p.then(resolve, reject)})));
    await settle(new Promise((resolve, reject) => upgraded.handlers.activate({waitUntil: p => p.then(resolve, reject)})));
    const expected = stale.filter(key => key.startsWith(prefix) && key !== upgraded.opened[0]);
    assert.deepEqual(upgraded.deleted.sort(), expected.sort(), label + ' removes only its own stale caches');
  }
  // The dashboard worker moved past v4 and must clear it; its shell must be servable.
  const host = load(WORKERS[0].file, ['aterus-shell-v4']);
  await settle(new Promise((resolve, reject) => host.handlers.install({waitUntil: p => p.then(resolve, reject)})));
  await settle(new Promise((resolve, reject) => host.handlers.activate({waitUntil: p => p.then(resolve, reject)})));
  assert.notEqual(host.opened[0], 'aterus-shell-v4');
  // The cache name carries a digest of every shell file, so any change to the shell makes a
  // new worker and a fresh cache: the cache-first worker can never serve a stale mix.
  const crypto = require('node:crypto');
  const digest = crypto.createHash('sha256');
  for (const entry of host.cached) {
    const name = entry === '/' ? 'index.html' : entry.slice(1);
    digest.update(entry + '\0').update(fs.readFileSync(path.join(__dirname, '../public', name))).update('\0');
  }
  const expected = digest.digest('hex').slice(0, 16);
  assert.equal(host.opened[0], 'aterus-shell-v18-' + expected,
    'the shell changed: set SHELL in host/public/sw.js to ' + expected);

  // Cache first: a cached shell file is answered without the network, and a miss goes to the
  // network and is kept. Nothing outside the list is ever stored.
  {
    let fetched = 0;
    const stored = [];
    const handlers = {};
    const cache = {match: async key => (key === '/js/main.js' ? 'cached main' : undefined), put: async key => { stored.push(key); }, addAll: async () => {}};
    vm.runInNewContext(fs.readFileSync(WORKERS[0].file, 'utf8'), {
      self: {location: {origin: ORIGIN}, addEventListener: (type, fn) => { handlers[type] = fn; }, clients: {claim: async () => {}}, skipWaiting() {}},
      caches: {open: async () => cache, keys: async () => [], delete: async () => true},
      URL, Response: {error: () => 'error'},
      fetch: async () => { fetched++; return {ok: true, clone() { return 'copy'; }}; },
    });
    const answer = async pathname => {
      let reply;
      const waits = [];
      handlers.fetch({request: {method: 'GET', url: ORIGIN + pathname}, respondWith: value => { reply = value; }, waitUntil: p => waits.push(p)});
      const result = await reply;
      await Promise.all(waits);
      return result;
    };
    assert.equal(await answer('/js/main.js'), 'cached main');
    assert.equal(fetched, 0, 'a cached shell file needs no network');
    await answer('/js/api.js');
    assert.equal(fetched, 1);
    assert.deepEqual(stored, ['/js/api.js'], 'a miss is fetched and kept');
  }
  assert.deepEqual(host.deleted, ['aterus-shell-v4'], 'activation removes the old aterus-shell-v4 cache');
  const server = fs.readFileSync(path.join(__dirname, '../http_server.py'), 'utf8');
  const shell = [...server.match(/SHELL_FILES = \(([\s\S]*?)\)/)[1].matchAll(/'([^']+)'/g)].map(match => '/' + match[1]);
  for (const entry of host.cached) {
    assert(entry === '/' || shell.includes(entry), 'service worker caches a path the host does not serve: ' + entry);
  }
  for (const entry of shell.filter(name => /\.(js|css)$/.test(name) && name !== '/sw.js')) {
    assert(host.cached.includes(entry), 'offline shell is missing ' + entry);
  }
  // Every module the app imports is served and cached, so nothing 404s online or offline.
  const jsRoot = path.join(__dirname, '../public/js');
  const walk = dir => fs.readdirSync(dir, {withFileTypes: true}).flatMap(entry =>
    entry.isDirectory() ? walk(path.join(dir, entry.name)) : entry.name.endsWith('.js') ? [path.join(dir, entry.name)] : []);
  for (const file of walk(jsRoot)) {
    for (const [, spec] of fs.readFileSync(file, 'utf8').matchAll(/^import [^;]*? from '(\.[^']+)';/gm)) {
      const served = '/' + path.relative(path.join(__dirname, '../public'), path.resolve(path.dirname(file), spec)).split(path.sep).join('/');
      assert(shell.includes(served), path.basename(file) + ' imports ' + served + ', which the host does not serve');
      assert(host.cached.includes(served), served + ' is missing from the offline shell');
    }
  }
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/, 'no inline scripts');
  // An icon the page declares for itself. Without one, a Chrome-based browser asks for
  // /favicon.ico, which the host's allowlist does not serve, so every load took a 404 -- on a
  // phone, over the tunnel. The icon it names has to be a file the host actually serves.
  const icons = [...html.matchAll(/<link rel="(?:shortcut )?icon"[^>]*href="([^"]+)"/g)].map(match => match[1]);
  assert(icons.length, 'index.html declares no icon, so browsers will ask for /favicon.ico');
  for (const href of icons) assert(shell.includes(href), 'the declared icon ' + href + ' is not served');
  assert(!shell.includes('/favicon.ico'), 'nothing serves /favicon.ico, which is why the icon is declared');
  assert.deepEqual(remoteProblems(html, cssFiles()), [], 'no remote assets; only allowlisted outbound links');
  // The checker itself must reject each kind of remote reference.
  const bad = [
    '<script src="https://cdn.example/x.js"></script>',
    '<img src="//cdn.example/x.png">',
    '<link rel="stylesheet" href="https://cdn.example/x.css">',
    '<a href="https://evil.example/" target="_blank" rel="noopener noreferrer">x</a>',
    '<a href="https://aterus.pages.dev/">no target</a>',
    '<a href="https://aterus.pages.dev/" target="_blank" rel="noreferrer">weak rel</a>',
    '<a href="https://github.com/allaboutaryan/Aterus/issues?x=1" target="_blank" rel="noopener noreferrer">near miss</a>',
  ];
  for (const sample of bad) assert.notDeepEqual(remoteProblems(sample, []), [], 'checker must reject ' + sample);
  assert.notDeepEqual(remoteProblems('', [['x.css', 'a { background: url(https://cdn.example/a.png) }']]), [], 'remote CSS url');
  assert.notDeepEqual(remoteProblems('', [['x.css', '@import "//cdn.example/a.css";']]), [], 'remote CSS import');
  assert.doesNotMatch(html, /\son[a-z]+=/, 'no inline event handlers');

  // Push: every message shows a notification with bounded text; a tap focuses Aterus or opens
  // the session; a bad session id never reaches a link; nothing touches Cache Storage.
  {
    const handlers = {};
    const shown = [];
    const opened = [];
    const posted = [];
    const cacheCalls = [];
    let windows = [];
    const self = {
      location: {origin: ORIGIN},
      addEventListener: (type, fn) => { handlers[type] = fn; },
      // Objects from the worker's realm are copied plainly before comparing.
      registration: {showNotification: async (title, options) => { shown.push(JSON.parse(JSON.stringify({title, ...options}))); }},
      clients: {claim: async () => {}, matchAll: async () => windows, openWindow: async url => { opened.push(url); }},
      skipWaiting() {},
    };
    const caches = new Proxy({}, {get: (_, name) => () => { cacheCalls.push(name); return Promise.resolve(); }});
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/sw.js'), 'utf8'), {self, caches, URL, Response: {}, fetch: async () => ({})});
    const run = async (type, event) => { let wait; handlers[type]({...event, waitUntil: p => { wait = p; }}); await wait; };
    const message = value => ({data: {json: () => value}});
    await run('push', message({title: 'Codex needs you', body: 'Fix login is waiting for your answer.', session: 'abc123'}));
    assert.deepEqual(shown.at(-1), {title: 'Codex needs you', body: 'Fix login is waiting for your answer.', tag: 'aterus-abc123', icon: '/icon-192.png', data: {session: 'abc123'}});
    await run('push', {data: {json: () => { throw new Error('not JSON'); }}});
    assert.deepEqual([shown.at(-1).title, shown.at(-1).body, shown.at(-1).tag], ['Aterus', 'A session needs you.', 'aterus'], 'unreadable messages still show the generic alert');
    await run('push', message({title: 'x'.repeat(500), body: 'y'.repeat(500), session: '../../evil'}));
    assert.equal(shown.at(-1).title.length, 80);
    assert.equal(shown.at(-1).body.length, 200);
    assert.deepEqual(shown.at(-1).data, {session: ''});
    const notification = data => ({data, close() { this.closed = true; }});
    await run('notificationclick', {notification: notification({session: 'abc123'})});
    assert.deepEqual(opened, ['/#/sessions/abc123'], 'cold start opens the session');
    await run('notificationclick', {notification: notification({session: 'javascript:alert(1)'})});
    assert.deepEqual(opened.at(-1), '/#/sessions');
    let focused = false;
    windows = [{url: 'https://other.example/', postMessage() { throw new Error('never another origin'); }},
      {url: ORIGIN + '/#/settings', postMessage: data => posted.push(JSON.parse(JSON.stringify(data))), focus: async () => { focused = true; }}];
    await run('notificationclick', {notification: notification({session: 'abc123'})});
    assert.deepEqual(posted, [{type: 'ATERUS_PUSH_TAP', session: 'abc123'}]);
    assert.equal(focused, true);
    assert.equal(opened.length, 2, 'an open Aterus window is reused');
    assert.deepEqual(cacheCalls, [], 'push and taps never touch Cache Storage');
  }
  console.log('PASS: service workers cache only the public shell, remove stale shell caches and match the served shell; push shows bounded text and taps open the checked session');
})().catch(error => { console.error(error); process.exit(1); });
