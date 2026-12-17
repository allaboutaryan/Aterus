'use strict';
// The signed shell. The worker is run in a sandbox with a fake network and fake Cache Storage,
// so every path through it can be taken: unsigned, signed, tampered with, and signed by
// somebody else. The key here is generated for this test and protects nothing.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PUBLIC = path.join(__dirname, '../public');
const SOURCE = fs.readFileSync(path.join(PUBLIC, 'sw.js'), 'utf8');
const b64 = bytes => Buffer.from(bytes).toString('base64url');

function keyPair() {
  const {privateKey} = crypto.generateKeyPairSync('ec', {namedCurve: 'P-256'});
  const jwk = crypto.createPublicKey(privateKey).export({format: 'jwk'});
  const raw = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]);
  return {privateKey, public: b64(raw)};
}

const sign = (privateKey, text) =>
  b64(crypto.sign('sha256', Buffer.from(text, 'utf8'), {key: privateKey, dsaEncoding: 'ieee-p1363'}));

// Cache Storage, enough of it to pin a key and fill a shell.
function caches() {
  const stores = new Map();
  const open = async name => {
    if (!stores.has(name)) {
      const entries = new Map();
      stores.set(name, {
        entries,
        async addAll(list) { for (const item of list) entries.set(item, 'addAll'); },
        async put(key, value) { entries.set(key, value); },
        async match(key) { return entries.get(key); },
      });
    }
    return stores.get(name);
  };
  return {stores, api: {open, async keys() { return [...stores.keys()]; }, async delete(name) { return stores.delete(name); }}};
}

// Runs the worker's install handler against a given shell, and says what happened.
async function install({key = '', files, manifest, signature, pinned}) {
  const {stores, api} = caches();
  if (pinned !== undefined) {
    (await api.open('aterus-trust')).entries.set('/__aterus_shell_key', {text: async () => pinned});
  }
  const fetched = [];
  const self = {
    addEventListener(name, handler) { (this.handlers ||= {})[name] = handler; },
    handlers: {}, caches: api, crypto: globalThis.crypto, clients: {claim() {}},
    registration: {}, location: {origin: 'https://example'}, skipWaiting() {},
  };
  const context = {
    self, caches: api, crypto: globalThis.crypto, URL, TextEncoder, atob: globalThis.atob, btoa: globalThis.btoa,
    Response: class { constructor(body) { this.body = body; this.ok = true; } async text() { return this.body; } },
    fetch: async (url) => {
      fetched.push(url);
      if (url === '/shell.json') return manifest === null ? {ok: false} : {ok: true, text: async () => manifest};
      if (url === '/shell-signature.txt') return signature === null ? {ok: false} : {ok: true, text: async () => signature};
      const body = files[url];
      if (body === undefined) return {ok: false};
      const response = () => ({ok: true, clone: () => response(), arrayBuffer: async () => Buffer.from(body)});
      return response();
    },
  };
  // SHELL_KEY is a constant in the shipped worker; this is the one knob the test turns.
  vm.runInNewContext(SOURCE.replace(/const SHELL_KEY = '[^']*';/, 'const SHELL_KEY = ' + JSON.stringify(key) + ';'), context);

  let error = null;
  await new Promise(resolve => self.handlers.install({waitUntil: promise => promise.then(() => resolve(), e => { error = e; resolve(); })}));
  const shell = [...stores.keys()].find(name => name.startsWith('aterus-shell-'));
  return {
    error, fetched,
    cached: shell ? [...stores.get(shell).entries.keys()] : [],
    pinned: stores.has('aterus-trust') ? stores.get('aterus-trust').entries.get('/__aterus_shell_key') : undefined,
  };
}

// The shell the worker says it wants, with real bytes for each file.
function shell() {
  const list = [...SOURCE.match(/const PUBLIC = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
  const files = {};
  for (const entry of list) files[entry] = 'contents of ' + entry;
  return {list, files};
}

function manifestFor(files) {
  const listed = {};
  for (const name of Object.keys(files).sort()) {
    listed[name] = crypto.createHash('sha256').update(Buffer.from(files[name])).digest('base64url');
  }
  return JSON.stringify({version: '0.0.0', algorithm: 'ECDSA-P256-SHA256', files: listed}, null, 2) + '\n';
}

(async () => {
  const {list, files} = shell();
  const release = keyPair();
  const manifest = manifestFor(files);
  const signature = sign(release.privateKey, manifest);

  // ---- A build that was never signed installs as it always did, and pins nothing. Taking the
  // protection away from a device that never had it would be the wrong failure.
  {
    const run = await install({files, manifest: null, signature: null});
    assert.equal(run.error, null, 'an unsigned build still installs');
    assert.deepEqual(run.cached, list, 'and caches the whole shell');
    assert.equal(run.pinned, undefined, 'and trusts no key, because it saw none');
  }

  // ---- A signed build installs, every file is checked against the signed list, and the key is
  // written down. This is the moment the trust is established.
  {
    const run = await install({key: release.public, files, manifest, signature});
    assert.equal(run.error, null, 'a signed shell installs');
    assert.deepEqual(run.cached.sort(), [...list].sort(), 'every file is cached');
    assert.equal(await run.pinned.text(), release.public, 'the key is pinned');
    for (const entry of list) assert.ok(run.fetched.includes(entry), entry + ' was fetched and hashed');
  }

  // ---- Once a key is pinned, an unsigned update does not install, and the shell already here
  // keeps running. This is the attack the whole thing exists for: a relay serving its own shell.
  {
    const run = await install({key: release.public, files, manifest: null, signature: null, pinned: release.public});
    assert.ok(run.error, 'an unsigned update is refused');
    assert.match(run.error.message, /not signed/);
    assert.deepEqual(run.cached, [], 'nothing was cached, so the install failed and the old shell stays');
  }

  // ---- A shell signed by somebody else is refused, even though it is signed, and even though
  // the worker shipping it says that other key is the right one.
  {
    const impostor = keyPair();
    const run = await install({
      key: impostor.public, files, manifest, signature: sign(impostor.privateKey, manifest), pinned: release.public,
    });
    assert.ok(run.error, 'a shell signed by another key is refused');
    assert.match(run.error.message, /key this device trusts/);
    assert.deepEqual(run.cached, []);
  }

  // ---- A file changed after signing is caught, even though the signature itself is good.
  {
    const tampered = {...files, '/js/main.js': 'contents of /js/main.js, and one more thing'};
    const run = await install({key: release.public, files: tampered, manifest, signature, pinned: release.public});
    assert.ok(run.error, 'a changed file is caught');
    assert.match(run.error.message, /does not match what was signed: \/js\/main\.js/);
    assert.deepEqual(run.cached, []);
  }

  // ---- A manifest changed after signing fails the signature, whatever it claims.
  {
    const edited = manifest.replace('"version": "0.0.0"', '"version": "9.9.9"');
    const run = await install({key: release.public, files, manifest: edited, signature, pinned: release.public});
    assert.ok(run.error, 'an edited manifest is refused');
    assert.match(run.error.message, /not signed by the key/);
  }

  // ---- A signed list that quietly leaves a file out is refused rather than half-installed.
  {
    const fewer = {...files};
    delete fewer['/js/api.js'];
    const short = manifestFor(fewer);
    const run = await install({
      key: release.public, files, manifest: short, signature: sign(release.privateKey, short), pinned: release.public,
    });
    assert.ok(run.error, 'a list that misses a file is refused');
    assert.match(run.error.message, /does not cover \/js\/api\.js/);
  }

  // ---- A file the signed list names but the server does not have.
  {
    const missing = {...files};
    delete missing['/js/keys.js'];
    const run = await install({key: release.public, files: missing, manifest, signature, pinned: release.public});
    assert.ok(run.error, 'a missing file is refused');
    assert.match(run.error.message, /incomplete: \/js\/keys\.js/);
  }

  // ---- A pinned key survives an update: activation clears this worker's own stale shells only.
  assert.match(SOURCE, /keys\.filter\(key => key\.startsWith\('aterus-shell-'\)/,
    'activation deletes only shell caches, so the pinned key is not swept away with them');
  assert.ok(!SOURCE.includes("delete('aterus-trust')"), 'nothing in the worker throws the pin away');

  // ---- The shipped worker carries the release key. Only the public half: the private half is
  // the owner's, is never in this repository, and the signer reads it from a path given on the
  // command line. A key that is not a real P-256 point would fail only on a device trying to
  // verify a real update, which is the worst possible place to find out, so it is checked here.
  const pinned = /const SHELL_KEY = '([^']*)';/.exec(SOURCE);
  assert.ok(pinned, 'the worker declares a SHELL_KEY');
  assert.notEqual(pinned[1], '', 'the release key is pinned in the shipped worker');
  const point = Buffer.from(pinned[1], 'base64url');
  assert.equal(point.length, 65, 'the pinned key is an uncompressed P-256 point, 65 bytes');
  assert.equal(point[0], 4, 'and carries the uncompressed point marker');
  // On the curve: y^2 == x^3 - 3x + b, modulo p. A point off the curve is not a key.
  const p256 = 2n ** 256n - 2n ** 224n + 2n ** 192n + 2n ** 96n - 1n;
  const b = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn;
  const x = BigInt('0x' + point.subarray(1, 33).toString('hex'));
  const y = BigInt('0x' + point.subarray(33, 65).toString('hex'));
  assert.ok(x < p256 && y < p256, 'both coordinates are inside the field');
  assert.equal((y * y - (x * x * x - 3n * x + b)) % p256, 0n, 'the pinned key is a point on P-256');
  // The private half must never appear here, in any form.
  assert.doesNotMatch(SOURCE, /PRIVATE KEY|"d"\s*:|'d'\s*:/, 'no private key material in the worker');
  const signer = fs.readFileSync(path.join(__dirname, '../../scripts/sign-shell.cjs'), 'utf8');
  assert.match(signer, /process\.argv\[2\]/, 'the signer reads the private key from a path, never from the repository');
  for (const name of ['shell.json', 'shell-signature.txt']) {
    const served = fs.readFileSync(path.join(__dirname, '../http_server.py'), 'utf8');
    assert.ok(served.includes("'" + name + "'"), 'the host serves ' + name);
  }

  console.log('PASS: unsigned builds install and pin nothing, a signed shell pins its key, and once pinned an unsigned, differently signed, edited or tampered shell is refused and the running shell is kept (fixtures only)');
})().catch(error => { console.error(error); process.exitCode = 1; });
