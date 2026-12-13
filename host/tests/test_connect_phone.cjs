// Pairing UI fixture tests only. No tunnel, browser, camera or phone claims.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');

const {createIndexedDB} = require('./fixtures/idb.cjs');

const PUBLIC = path.join(__dirname, '../public');

class Element {
  constructor(tag = 'div') {
    this.tag = tag; this.children = []; this.value = ''; this.hidden = false; this.disabled = false;
    this.textContent = ''; this.attributes = {}; this.dataset = {};
    this.classList = {contains: () => false, toggle() {}, add() {}, remove() {}};
  }
  append(...items) { this.children.push(...items); }
  replaceChildren(...items) { this.children = items; }
  setAttribute(k, v) { this.attributes[k] = v; }
  removeAttribute(k) { delete this.attributes[k]; delete this[k]; }
  addEventListener() {}
  focus() { globalThis.document.activeElement = this; }
}

function setGlobal(name, value) {
  Object.defineProperty(globalThis, name, {value, configurable: true, writable: true});
}

// Fresh DOM, timers and fake host for every scenario.
function setup(store) {
  const nodes = {};
  const $ = id => nodes[id] ||= new Element();
  $('device-name').value = 'My phone';
  ['phone-stop', 'phone-qr', 'phone-link', 'phone-waiting', 'pair-restart'].forEach(id => { $(id).hidden = true; });
  $('phone-create').disabled = true;
  const calls = [], timers = [], intervals = [], history = [];
  let handler = async () => ({});
  setGlobal('document', {getElementById: $, createElement: tag => new Element(tag), querySelectorAll: () => []});
  setGlobal('location', {hash: '#pair=ABC123', pathname: '/', search: ''});
  setGlobal('history', {replaceState: (...args) => history.push(args)});
  setGlobal('navigator', {clipboard: {writeText: async () => {}}});
  setGlobal('setTimeout', fn => { timers.push(fn); return timers.length; });
  setGlobal('setInterval', fn => { intervals.push(fn); return intervals.length; });
  setGlobal('fetch', async (url, options) => {
    const body = options.body === undefined ? undefined : JSON.parse(options.body);
    calls.push([url, body]);
    const data = await handler(url, body);
    if (data && data.__status) return {ok: false, status: data.__status, json: async () => data.body};
    return {ok: true, status: 200, json: async () => data};
  });
  store.state = {owner: true};
  return {$, calls, timers, intervals, history, setHandler: fn => { handler = fn; }};
}
const tick = () => new Promise(resolve => setImmediate(resolve));
const load = file => import(pathToFileURL(path.join(PUBLIC, 'js', file)).href);

(async () => {
  const realSetTimeout = setTimeout;
  const {store} = await load('store.js');
  const {claimPairCode, createPhonePairing, sealedChannel, forgetChannel} = await load('views/auth.js');
  const {bindDevices} = await load('views/devices.js');

  // Phone: fragment code is claimed and stripped, the secret stays in memory.
  const f = setup(store);
  let boots = 0;
  claimPairCode();
  assert.equal(f.$('pair-code').value, 'ABC123');
  // Scanned: the 12-character token is not something to read, retype or mistake for the
  // 6-digit code, and the step the scan already completed is not repeated.
  assert.equal(f.$('pair-code-field').hidden, true, 'the token field is hidden after a scan');
  assert.equal(f.$('pair-intro').hidden, true, 'the first step is not repeated after a scan');
  assert.equal(f.$('pair-hint').textContent, 'Name this device and tap Connect device.');
  // The page and the view say the same single line while a code still has to be found.
  const shell = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
  const authSource = fs.readFileSync(path.join(PUBLIC, 'js/views/auth.js'), 'utf8');
  const line = authSource.match(/const SCAN_HINT = '([^']+)';/)[1];
  assert.ok(shell.includes('<p id="pair-hint" class="muted">' + line + '</p>'), 'the page starts with the same line');
  assert.equal(line.split('. ').length, 1, 'one sentence, not two');
  assert.equal(f.history[0][2], '/', 'remove pairing secret fragment immediately');
  createPhonePairing({onApproved: async () => { boots++; }});
  let statuses = 0;
  f.setHandler(async (url, body) => {
    if (url === '/api/pair-request') { assert.equal(body.code, 'ABC123'); return {id: 'r1', secret: 'private-poll-secret', verification: '042917', expires_in: 600}; }
    if (url === '/api/pair-status') { assert.equal(body.secret, 'private-poll-secret'); return {state: ++statuses === 1 ? 'pending' : 'approved'}; }
    throw new Error('unexpected endpoint ' + url);
  });
  await f.$('pair-form').onsubmit({preventDefault() {}});
  assert.equal(f.$('pair-code').value, '');
  assert.equal(f.$('pair-submit').disabled, true);
  const wait = f.$('phone-waiting');
  assert.equal(wait.hidden, false);
  assert.equal(f.$('pair-fields').hidden, true, 'while waiting, only the code is on screen');
  assert.equal(f.$('pair-verification').textContent, '042 917', 'the code to type on the computer, grouped for reading');
  assert.match(f.$('pair-message').textContent, /Type this code on your computer/);
  assert.doesNotMatch(f.$('pair-message').textContent + f.$('pair-verification').textContent, /private-poll-secret/);
  // The waiting screen shows only this step: the earlier "scan the QR" hint goes, the code's
  // lifetime counts down, and the phone can give up and start again.
  assert.equal(f.$('pair-hint').hidden, true, 'the previous step is not repeated while the code shows');
  assert.match(f.$('pair-expiry').textContent, /^Code expires in (10:00|9:59)$/);
  assert.equal(f.$('pair-restart').hidden, false, 'Start again is offered while waiting');
  f.timers.shift()(); await tick(); assert.equal(boots, 0);
  f.timers.shift()(); await tick(); assert.equal(boots, 1);
  assert.equal(f.$('pair-submit').disabled, false);
  // Once the workspace opens, the sign-in screen is reset: if this phone is signed out
  // later it shows the pairing form, not a stale "Approved" panel.
  assert.equal(f.$('phone-waiting').hidden, true, 'no stale approval panel');
  assert.equal(f.$('pair-fields').hidden, false, 'pairing form ready for next time');
  assert.equal(f.$('pair-verification').textContent, '');
  assert.equal(f.$('pair-restart').hidden, true, 'no stray Start again under the form next time');
  assert.equal(f.$('pair-expiry').textContent, '');
  assert.equal(f.$('pair-hint').hidden, false);
  assert.equal(f.calls.filter(([url]) => url === '/api/pair').length, 0, 'approval gate cannot call legacy direct pairing');

  // An in-flight QR response cannot resurrect a stopped connection.
  const raced = setup(store);
  let resolvePairing, tunnelReady = true;
  raced.setHandler(async url => {
    if (url === '/api/connect') return {connection: {state: tunnelReady ? 'ready' : 'stopped', installed: true}, public_origin: tunnelReady ? 'https://example.trycloudflare.com' : ''};
    if (url === '/api/pair-requests') return [];
    if (url === '/api/pairing') return new Promise(resolve => { resolvePairing = resolve; });
    if (url === '/api/connect/stop') { tunnelReady = false; return {connection: {state: 'stopped', installed: true}, public_origin: ''}; }
    if (url === '/api/devices') return [];
    return {};
  });
  await bindDevices().show(); await tick();
  const creating = raced.$('phone-create').onclick(); await tick();
  await raced.$('phone-stop').onclick();
  resolvePairing({code: 'STALE', expires_in: 600, url: 'https://example.trycloudflare.com/#pair=STALE'}); await creating;
  assert.equal(raced.$('phone-qr').hidden, true, 'in-flight QR response cannot resurrect stopped connection');
  assert.equal(raced.$('phone-code').textContent, '');

  // Devices checks for a phone's request every second while a QR code is out, so the code the
  // phone shows appears on the computer almost at once; otherwise every three seconds.
  {
    const quick = setup(store);
    quick.setHandler(async url => {
      if (url === '/api/connect') return {connection: {state: 'ready', installed: true}, public_origin: 'https://example.trycloudflare.com'};
      if (url === '/api/pair-requests') return [];
      if (url === '/api/pairing') return {code: 'QUICK1', expires_in: 600, url: 'https://example.trycloudflare.com/#pair=QUICK1'};
      if (url === '/api/devices') return [];
      return {};
    });
    await bindDevices().show(); await tick();
    const loop = quick.intervals.at(-1);
    const checks = () => quick.calls.filter(([url]) => url === '/api/pair-requests').length;
    let before = checks();
    for (let i = 0; i < 3; i++) { loop(); await tick(); }
    assert.equal(checks() - before, 1, 'no QR code: one check every 3 s');
    await quick.$('phone-create').onclick(); await tick();
    before = checks();
    for (let i = 0; i < 3; i++) { loop(); await tick(); }
    assert.equal(checks() - before, 3, 'QR code out: a check every second');
  }

  // Rejected or expired: say why, and offer one clear way to start again.
  for (const [state, pattern] of [['rejected', /not approved/], ['expired', /expired/]]) {
    const ended = setup(store);
    createPhonePairing({onApproved: async () => { throw new Error('must not boot'); }});
    ended.setHandler(async url => url === '/api/pair-request' ? {id: 'r', secret: 's', verification: '123456', expires_in: 600} : {state});
    await ended.$('pair-form').onsubmit({preventDefault() {}}); ended.timers.shift()(); await tick();
    assert.match(ended.$('pair-message').textContent, pattern);
    assert.equal(ended.$('pair-verification').textContent, '', 'a dead code is not left on screen');
    assert.equal(ended.$('pair-expiry').textContent, '', 'no countdown for a dead code');
    assert.equal(ended.$('pair-restart').hidden, false);
    assert.equal(ended.timers.length, 0, 'no more polling');
    ended.$('pair-restart').onclick();
    assert.equal(ended.$('pair-fields').hidden, false);
    assert.equal(ended.$('phone-waiting').hidden, true);
    assert.equal(ended.$('pair-restart').hidden, true);
    assert.equal(ended.$('pair-hint').hidden, false, 'the how-to hint is back with the form');
    assert.equal(ended.$('pair-submit').disabled, false);
    assert.equal(globalThis.document.activeElement, ended.$('pair-code'), 'ready for the new code');
  }

  // A code that is not valid any more points back to the computer.
  const invalid = setup(store);
  createPhonePairing();
  invalid.setHandler(async () => ({__status: 400, body: {error: 'Pairing code is invalid or expired. Generate a new code on the computer.', code: 'PAIRING_INVALID'}}));
  await invalid.$('pair-form').onsubmit({preventDefault() {}});
  assert.match(invalid.$('auth-error').textContent, /new QR code on your computer/);
  assert.equal(invalid.$('pair-submit').disabled, false);
  assert.equal(invalid.$('pair-fields').hidden, false);

  // The Devices view is static markup: nothing is injected or hidden at runtime.
  const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
  const devicesPage = html.slice(html.indexOf('id="devices-page"'), html.indexOf('</section>\n  </main>'));
  for (const id of ['phone-setup', 'phone-start', 'phone-create', 'phone-qr', 'phone-link', 'phone-requests', 'pair-result', 'devices-list']) assert.match(devicesPage, new RegExp('id="' + id + '"'));
  // The phone link carries the one-use pairing code: it comes with a warning.
  assert.match(html, /<div id="phone-link"[^>]*hidden>[\s\S]*?Only open this link on your own phone\.[\s\S]*?<\/div>/);
  // The code on the phone is full-contrast text.
  const css = fs.readFileSync(path.join(PUBLIC, 'css', 'components.css'), 'utf8');
  assert.match(css, /\.phone-waiting \.pair-verification \{[^}]*color: var\(--text\);/);
  // Phone names are short.
  assert.match(html, /<input id="device-name"[^>]*maxlength="40"/);
  assert.doesNotMatch(html, /device-panel|create-code|pairing-output/, 'legacy pairing panel removed');
  for (const file of ['views/auth.js', 'views/devices.js']) {
    const source = fs.readFileSync(path.join(PUBLIC, 'js', file), 'utf8');
    assert.doesNotMatch(source, /localStorage|sessionStorage|caches\.|indexedDB/, 'the pairing secret stays in memory, and storage is only ever reached through keystore.js');
    assert.doesNotMatch(source, /\.prepend\(|createElement\('section'\)/, 'no runtime panel injection');
  }
  // ---- The sealed channel is agreed while pairing, and only once the owner has approved.
  {
    const sealing = setup(store);
    // The device this phone is: whatever it writes down here is what a reload will find.
    const device = new Map();
    setGlobal('indexedDB', createIndexedDB({data: device}));
    await forgetChannel();
    assert.equal(sealedChannel(), null, 'nothing is agreed before a pairing');

    // The computer's half, made here the way the computer makes it.
    const seal = await load('seal.js');
    const computer = await seal.generate();
    let offered = null, relay = null;
    createPhonePairing({onApproved: async () => {}});
    sealing.setHandler(async (url, body) => {
      if (url === '/api/pair-request') {
        offered = body.public;
        return {id: 'r2', secret: 's2', verification: '112233', expires_in: 600};
      }
      if (url === '/api/pair-status') return {state: 'approved', relay};
      throw new Error('unexpected endpoint ' + url);
    });

    // A pairing the computer cannot seal: no relay block, and pairing still works.
    relay = null;
    sealing.$('pair-code').value = 'ABC123';
    await sealing.$('pair-form').onsubmit({preventDefault() {}});
    assert.match(offered || '', /^[A-Za-z0-9_-]{87}$/, 'the phone offers a P-256 public key');
    assert.notEqual(offered, (await seal.generate()).public, 'and a different one each time');
    await sealing.timers.shift()();
    assert.equal(sealedChannel(), null, 'a computer that cannot seal gets no channel, and pairs anyway');

    // A pairing the computer can seal.
    const room = 'R'.repeat(43);
    relay = {room, public: computer.public};
    sealing.$('pair-code').value = 'ABC123';
    await sealing.$('pair-form').onsubmit({preventDefault() {}});
    const phonePublic = offered;
    await sealing.timers.shift()();
    const agreed = sealedChannel();
    assert.ok(agreed, 'the phone agreed a channel');
    assert.equal(agreed.room, room, 'and knows which room to meet in');

    assert.deepEqual([agreed.sent, agreed.received], [0, 0], 'and starts both counts at nothing');
    // Written down at approval, before a single frame has moved. A phone that pairs and is then
    // closed straight away must still have its channel next time, so this cannot wait for the
    // first frame to save it.
    assert.ok(device.has('relay'), 'the channel is on the device as soon as it is agreed');
    assert.deepEqual([device.get('relay').sent, device.get('relay').received], [0, 0]);

    // The two halves really are one channel: what the computer seals, this phone opens.
    const computerKeys = await seal.derive(computer.privateKey, phonePublic, 'host', computer.public);
    const message = new TextEncoder().encode('Which project should agents work in?');
    const frame = await seal.seal(computerKeys.send, message, room, 1);
    assert.equal(Buffer.from(await agreed.open(frame)).toString(), 'Which project should agents work in?');
    assert.equal(agreed.received, 1, 'the phone remembers which frame it has taken');
    await assert.rejects(() => agreed.open(frame), 'and will not take the same one twice');
    const reply = await agreed.seal(new TextEncoder().encode('y'));
    assert.equal(Buffer.from((await seal.open(computerKeys.receive, reply, room)).plaintext).toString(), 'y');
    assert.equal(agreed.sent, 1, 'its own frames are counted too');

    // A key the owner never approved opens nothing.
    const stranger = await seal.generate();
    const strangerKeys = await seal.derive(stranger.privateKey, phonePublic, 'host', stranger.public);
    await assert.rejects(() => seal.open(strangerKeys.receive, reply, room), 'an unpaired computer reads nothing');

    // ---- Kept on the device, and kept narrowly: the channel and nothing else. The pairing
    // secret and the code typed on the computer are not part of this record and never were.
    assert.deepEqual(Object.keys(device.get('relay')).sort(), ['receive', 'received', 'room', 'send', 'sent'],
      'the record is the channel, and nothing more of the pairing');
    assert.equal(device.get('relay').room, room);
    assert.equal(JSON.stringify(device.get('relay')).includes('s2'), false, 'the pairing secret is not written down');

    // ---- The reload. A phone reopening its Home Screen icon starts with nothing in memory, so
    // this is a fresh copy of the page reading the same device. No pairing happens here: there
    // is no code to type, no request to approve, and no new key pair.
    const offeredBefore = offered;
    const reopened = await import(pathToFileURL(path.join(PUBLIC, 'js', 'views/auth.js')).href + '?reload');
    assert.equal(reopened.sealedChannel(), null, 'the new page starts with nothing in memory');
    sealing.setHandler(async url => {
      if (url === '/api/state') return {owner: false, agents: [], sessions: []};
      if (url === '/api/pair-request' || url === '/api/pair-status') throw new Error('a reload must not pair again');
      return {};
    });
    await reopened.boot();
    const resumed = reopened.sealedChannel();
    assert.ok(resumed, 'the phone has its channel back');
    assert.equal(resumed.room, room, 'in the same room as before');
    assert.equal(offered, offeredBefore, 'and no new key pair was offered to anybody');
    assert.deepEqual([resumed.sent, resumed.received], [agreed.sent, agreed.received],
      'with the counters it had, so nothing it already accepted can arrive again');

    // It is the same channel, not merely a similar one: the computer's next frame opens, and the
    // frame it had already taken before the reload does not.
    const next = await seal.seal(computerKeys.send, new TextEncoder().encode('still here'), room, resumed.received + 1);
    assert.equal(Buffer.from(await resumed.open(next)).toString(), 'still here');
    await assert.rejects(() => resumed.open(frame), 'a frame accepted before the reload is still refused after it');
    assert.equal(device.get('relay').received, resumed.received, 'and the new mark is written down too');

    // ---- Signing out takes it off the device, not just out of memory. Revocation arrives at
    // the same place: the host answers 401, the page forgets, and the key goes with it.
    await reopened.signedOut();
    assert.equal(reopened.sealedChannel(), null, 'being signed out gives up the channel');
    assert.equal(device.size, 0, 'and the keys are gone from the device');

    await forgetChannel();
    assert.equal(sealedChannel(), null, 'signing out gives up the channel');
  }

  setGlobal('setTimeout', realSetTimeout);
  console.log('PASS: immediate fragment stripping, memory-only pending pairing, grouped code to type on the computer, approved/rejected/expired/invalid states with one way back, disconnected QR invalidation, static Devices view, sealed channel agreed at approval, kept across a reload with its counters and given up on sign-out or revocation (fixtures only)');
})().catch(error => { console.error(error); process.exitCode = 1; });
