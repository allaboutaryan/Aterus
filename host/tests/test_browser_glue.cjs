// Browser glue fixtures only: no DOM rendering, real xterm, network or agent claims.
const assert = require('node:assert/strict');
const path = require('node:path');
const {pathToFileURL} = require('node:url');

class Element {
  constructor() {
    this.value = ''; this.textContent = ''; this.disabled = false; this.open = false; this.children = [];
    this.classList = {add() {}, remove() {}, toggle() {}, contains() { return false; }};
  }
  addEventListener() {}
  append(...items) { this.children.push(...items); }
  setAttribute(key, value) { (this.attributes ||= {})[key] = String(value); }
  replaceChildren(...items) { this.children = items; }
  showModal() { this.open = true; }
  close() { this.open = false; }
  querySelector() { return null; }
}
const elements = {};
Object.assign(globalThis, {
  document: {getElementById: id => elements[id] ||= new Element(), createElement: () => new Element(), querySelectorAll: () => []},
  requestAnimationFrame() {},
  fetch: () => new Promise(() => {}),
});
const tick = () => new Promise(resolve => setImmediate(resolve));
const load = file => import(pathToFileURL(path.join(__dirname, '../public/js', file)).href);

(async () => {
  const {promptInput, send, pollOutput, terminalState: view} = await load('views/terminal.js');
  view.selected = {agent: 'opencode', controls: {variant: 'legacy-go', submit: '\x13'}};
  assert.equal(promptInput('hello'), 'hello\x13');
  view.selected = {agent: 'opencode', controls: {variant: 'modern', submit: '\r'}};
  assert.equal(promptInput('hello'), 'hello\r');
  view.selected = {agent: 'claude'};
  assert.equal(promptInput('hello'), 'hello\r');
  view.selected = {agent: 'opencode', controls: {variant: 'unknown'}};
  assert.throws(() => promptInput('hello'), /unrecognized version/);

  const requests = [];
  globalThis.fetch = (url, options) => new Promise(resolve => requests.push({url, options, resolve}));
  view.selected = {id: 'first', state: 'running'};
  view.generation = 1;
  const first = send('a'), second = send('b');
  await tick(); assert.equal(requests.length, 1, 'input must serialize');
  assert.equal(JSON.parse(requests[0].options.body).text, 'a');
  requests[0].resolve({ok: true, json: async () => ({ok: true})}); await first; await tick();
  assert.equal(requests.length, 2);
  assert.equal(JSON.parse(requests[1].options.body).text, 'b');
  requests[1].resolve({ok: true, json: async () => ({ok: true})}); await second;

  const third = send('c'); const stale = send('do not deliver'); stale.catch(() => {});
  await tick();
  view.generation++;
  view.selected = {id: 'second', state: 'running'};
  requests[2].resolve({ok: true, json: async () => ({ok: true})}); await third;
  await assert.rejects(stale, /input discarded/); assert.equal(requests.length, 3);

  let written, finish;
  view.terminal = {options: {}, write: (bytes, callback) => { written = bytes; finish = callback; }};
  view.offset = 0;
  view.polling = false;
  const raw = Buffer.from('\x1b[2J\x1b[Hred\x1b[31m\xe2', 'binary');
  globalThis.fetch = async () => ({ok: true, json: async () => ({data: raw.toString('base64'), offset: raw.length, state: 'running'})});
  const output = pollOutput(); await tick();
  assert.deepEqual(Buffer.from(written), raw, 'ANSI bytes must reach xterm unchanged');
  assert.equal(view.offset, 0, 'commit offset only after renderer consumes bytes');
  finish(); await output; assert.equal(view.offset, raw.length);
  const full = Buffer.alloc(131072); for (let i = 0; i < full.length; i++) full[i] = i % 256;
  globalThis.fetch = async () => ({ok: true, json: async () => ({data: full.toString('base64'), offset: raw.length + full.length, state: 'running'})});
  const large = pollOutput(); await tick();
  assert.deepEqual(Buffer.from(written), full, 'all byte values and a full output chunk must reach xterm unchanged');
  finish(); await large;
  const consumed = raw.length + full.length;
  assert.equal(view.offset, consumed);
  globalThis.fetch = async () => { throw new Error('offline'); }; await pollOutput();
  assert.equal(view.offset, consumed, 'reconnect keeps last consumed offset');
  assert.match(elements['terminal-error'].textContent, /reconnecting/);
  globalThis.fetch = async () => ({ok: true, json: async () => ({data: '', offset: consumed, state: 'stopped'})});
  await pollOutput();
  assert.equal(elements['terminal-input'].disabled, true);
  assert.equal(elements['send-input'].disabled, true);
  assert.equal(elements['stop-session'].disabled, true);
  await assert.rejects(send('after exit'), /no longer running/);

  let unauthorized = 0;
  const {api, onUnauthorized} = await load('api.js');
  onUnauthorized(() => unauthorized++);
  globalThis.fetch = async () => ({ok: false, status: 401, json: async () => ({error: 'Pair this device to continue', code: 'UNPAIRED'})});
  await assert.rejects(api('/api/state'), error => error.message === 'Pair this device to continue' && error.code === 'UNPAIRED' && error.status === 401);
  assert.equal(unauthorized, 1, 'a 401 returns the user to sign-in');
  globalThis.fetch = async () => ({ok: false, status: 400, json: async () => ({})});
  await assert.rejects(api('/api/state', undefined, {fallback: 'Output disconnected'}),
    error => error.message === 'Output disconnected' && error.code === 'UNKNOWN' && error.status === 400);
  assert.equal(unauthorized, 1, 'only 401 triggers sign-in');
  console.log('PASS: ordered input, stale-session input rejection, raw VT byte delivery, consumed offsets, reconnect offset preservation, 401 sign-in, stable error codes (fixtures only)');
})().catch(error => { console.error(error); process.exitCode = 1; });
