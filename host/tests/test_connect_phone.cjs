// Pairing UI fixture tests only. No tunnel, browser, camera or phone claims.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');

const PUBLIC = path.join(__dirname, '../public');

class Element {
  constructor(tag = 'div') {
    this.tag = tag; this.children = []; this.value = ''; this.hidden = false; this.disabled = false;
    this.textContent = ''; this.attributes = {};
    this.classList = {contains: () => false, toggle() {}, add() {}, remove() {}};
  }
  append(...items) { this.children.push(...items); }
  replaceChildren(...items) { this.children = items; }
  setAttribute(k, v) { this.attributes[k] = v; }
  removeAttribute(k) { delete this.attributes[k]; delete this[k]; }
  addEventListener() {}
}

function setGlobal(name, value) {
  Object.defineProperty(globalThis, name, {value, configurable: true, writable: true});
}

// Fresh DOM, timers and fake host for every scenario.
function setup(store) {
  const nodes = {};
  const $ = id => nodes[id] ||= new Element();
  $('device-name').value = 'My phone';
  ['phone-stop', 'phone-qr', 'phone-address', 'phone-copy'].forEach(id => { $(id).hidden = true; });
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
  const {claimPairCode, createPhonePairing} = await load('views/auth.js');
  const {bindDevices} = await load('views/devices.js');

  // Phone: fragment code is claimed and stripped, the secret stays in memory.
  const f = setup(store);
  let boots = 0;
  claimPairCode();
  assert.equal(f.$('pair-code').value, 'ABC123');
  assert.equal(f.history[0][2], '/', 'remove pairing secret fragment immediately');
  createPhonePairing({onApproved: async () => { boots++; }});
  let statuses = 0;
  f.setHandler(async (url, body) => {
    if (url === '/api/pair-request') { assert.equal(body.code, 'ABC123'); return {id: 'r1', secret: 'private-poll-secret', verification: 'green river', expires_in: 600}; }
    if (url === '/api/pair-status') { assert.equal(body.secret, 'private-poll-secret'); return {state: ++statuses === 1 ? 'pending' : 'approved'}; }
    throw new Error('unexpected endpoint ' + url);
  });
  await f.$('pair-form').onsubmit({preventDefault() {}});
  assert.equal(f.$('pair-code').value, '');
  assert.equal(f.$('pair-submit').disabled, true);
  const wait = f.$('phone-waiting');
  assert.equal(wait.hidden, false);
  assert.match(wait.textContent, /green river/);
  assert.doesNotMatch(wait.textContent, /private-poll-secret/);
  f.timers.shift()(); await tick(); assert.equal(boots, 0);
  f.timers.shift()(); await tick(); assert.equal(boots, 1);
  assert.equal(f.$('pair-submit').disabled, false);
  assert.equal(f.calls.filter(([url]) => url === '/api/pair').length, 0, 'approval gate cannot call legacy direct pairing');

  // Owner: QR needs a ready HTTPS origin; approval needs comparison confirmation.
  const owner = setup(store);
  let ready = true;
  owner.setHandler(async url => {
    if (url === '/api/connect') return {connection: {state: ready ? 'ready' : 'stopped', installed: true}, public_origin: ready ? 'https://example.trycloudflare.com' : ''};
    if (url === '/api/pair-requests') return [{id: 'request', name: 'Phone', verification: 'amber hill'}];
    if (url === '/api/pairing') return {code: 'ONE', expires_in: 600, url: 'https://example.trycloudflare.com/#pair=ONE'};
    if (url === '/api/devices') return [];
    return {};
  });
  bindDevices();
  await owner.$('devices-nav').onclick(); await tick();
  const [create, qr, code, address] = ['phone-create', 'phone-qr', 'phone-code', 'phone-address'].map(owner.$);
  assert.equal(create.disabled, false);
  await create.onclick(); assert.equal(qr.hidden, false); assert.match(qr.src, /code=ONE/); assert.equal(address.hidden, false);
  const request = owner.$('phone-requests').children[2], label = request.children[2], approve = request.children[3].children[0];
  assert.equal(approve.disabled, true, 'approval requires comparison confirmation');
  label.children[0].checked = true; label.children[0].onchange(); assert.equal(approve.disabled, false);
  ready = false; owner.intervals[0](); await tick();
  assert.equal(qr.hidden, true, 'stale QR hidden after tunnel disconnect');
  assert.equal(qr.src, undefined, 'stale QR URL removed');
  assert.equal(create.disabled, true); assert.equal(address.hidden, true); assert.equal(code.textContent, '');
  assert(!owner.calls.some(([url]) => url === '/api/connect/start'), 'the tunnel starts only on explicit action');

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
  bindDevices();
  await raced.$('devices-nav').onclick(); await tick();
  const creating = raced.$('phone-create').onclick(); await tick();
  await raced.$('phone-stop').onclick();
  resolvePairing({code: 'STALE', expires_in: 600, url: 'https://example.trycloudflare.com/#pair=STALE'}); await creating;
  assert.equal(raced.$('phone-qr').hidden, true, 'in-flight QR response cannot resurrect stopped connection');
  assert.equal(raced.$('phone-code').textContent, '');

  // Rejection re-enables the form and explains what happened.
  const rejected = setup(store);
  createPhonePairing({onApproved: async () => { throw new Error('must not boot'); }});
  rejected.setHandler(async url => url === '/api/pair-request' ? {id: 'r', secret: 's', verification: 'phrase', expires_in: 600} : {state: 'rejected'});
  await rejected.$('pair-form').onsubmit({preventDefault() {}}); rejected.timers.shift()(); await tick();
  assert.match(rejected.$('phone-waiting').textContent, /rejected/); assert.equal(rejected.$('pair-submit').disabled, false);

  // The Devices view is static markup: nothing is injected or hidden at runtime.
  const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
  const devicesPage = html.slice(html.indexOf('id="devices-page"'), html.indexOf('</section>\n  </main>'));
  for (const id of ['phone-setup', 'phone-start', 'phone-create', 'phone-qr', 'phone-requests', 'devices-list']) assert.match(devicesPage, new RegExp('id="' + id + '"'));
  assert.doesNotMatch(html, /device-panel|create-code|pairing-output/, 'legacy pairing panel removed');
  for (const file of ['views/auth.js', 'views/devices.js']) {
    const source = fs.readFileSync(path.join(PUBLIC, 'js', file), 'utf8');
    assert.doesNotMatch(source, /localStorage|sessionStorage|caches\./, 'pair request secret stays in memory');
    assert.doesNotMatch(source, /\.prepend\(|createElement\('section'\)/, 'no runtime panel injection');
  }
  setGlobal('setTimeout', realSetTimeout);
  console.log('PASS: immediate fragment stripping, memory-only pending pairing, owner comparison gate, approved/rejected flow, disconnected QR invalidation, static Devices view (fixtures only)');
})().catch(error => { console.error(error); process.exitCode = 1; });
