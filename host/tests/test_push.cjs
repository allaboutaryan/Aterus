// Notifications on this device: support checks, permission asked only on a tap, subscribe and
// settings requests, renewal at launch, turn off, and the jump to a session after a tap.
// Fixtures only: no browser, push service or real agent.
const assert = require('node:assert/strict');
const {createHost, fail, load, tick} = require('./fixtures/dom.cjs');

function setGlobal(name, value) {
  Object.defineProperty(globalThis, name, {value, configurable: true, writable: true});
}

function storage(initial = {}) {
  const data = {...initial};
  return {data, getItem: key => (key in data ? data[key] : null), setItem: (key, value) => { data[key] = String(value); },
    removeItem: key => { delete data[key]; }};
}

const KEY = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';
const keyBytes = text => Uint8Array.from(Buffer.from(text, 'base64url'));

// A browser with push: a service worker registration whose push manager records calls.
function browser({permission = 'default', answer = 'granted', standalone = true, ios = false, existing = null} = {}) {
  const log = [];
  const listeners = {};
  let current = existing;
  const subscription = (key, endpoint = 'https://web.push.apple.com/new') => ({
    endpoint,
    options: {applicationServerKey: key.buffer},
    toJSON: () => ({endpoint, keys: {p256dh: 'p256', auth: 'auth'}}),
    unsubscribe: async () => { log.push('unsubscribe ' + endpoint); current = null; return true; },
  });
  const pushManager = {
    getSubscription: async () => current,
    subscribe: async options => {
      log.push('subscribe');
      assert.equal(options.userVisibleOnly, true);
      current = subscription(options.applicationServerKey);
      return current;
    },
  };
  setGlobal('isSecureContext', true);
  setGlobal('PushManager', function PushManager() {});
  setGlobal('Notification', {
    permission,
    requestPermission: async () => { log.push('ask'); globalThis.Notification.permission = answer; return answer; },
  });
  setGlobal('navigator', {
    userAgent: ios ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' : 'Mozilla/5.0 (Macintosh)',
    standalone,
    serviceWorker: {
      ready: Promise.resolve({pushManager}),
      addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); },
    },
  });
  setGlobal('matchMedia', () => ({matches: standalone}));
  return {log, listeners, subscription, set: value => { current = value; }};
}

(async () => {
  const host = createHost();
  setGlobal('localStorage', storage());
  const push = await load('views/push.js');
  const off = {available: true, key: KEY, subscribed: false, show_text: false, quiet_start: null, quiet_end: null};

  // ---- Support: iPhone Safari outside the Home Screen app has no push; say where it works.
  setGlobal('isSecureContext', true);
  setGlobal('PushManager', undefined);
  setGlobal('Notification', undefined);
  setGlobal('navigator', {userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', standalone: false, serviceWorker: {}});
  setGlobal('matchMedia', () => ({matches: false}));
  assert.equal(push.pushSupport(), 'home-screen');
  host.route({'GET /api/push': () => off});
  await push.showPush();
  assert.match(host.$('push-status').textContent, /Home Screen/);
  assert.equal(host.$('push-enable').hidden, true);
  setGlobal('navigator', {userAgent: 'Mozilla/5.0 (X11; Linux)', serviceWorker: {}});
  assert.equal(push.pushSupport(), 'unsupported');
  browser();
  assert.equal(push.pushSupport(), 'ok');

  // ---- The computer cannot send (no cryptography in a source install): push stays off.
  host.route({'GET /api/push': () => ({...off, available: false, key: null})});
  await push.showPush();
  assert.match(host.$('push-status').textContent, /cryptography/);
  assert.equal(host.$('push-enable').hidden, true);

  // ---- Opening Settings never asks for permission; the button does.
  const page = browser();
  push.bindPush();
  host.route({'GET /api/push': () => off});
  await push.showPush();
  assert.deepEqual(page.log, [], 'no permission prompt without a tap');
  assert.equal(host.$('push-enable').hidden, false);
  assert.equal(host.$('push-options').hidden, true);
  host.route({'POST /api/push/subscribe': ({body}) => ({...off, subscribed: true, endpoint: body.endpoint})});
  await host.$('push-enable').onclick();
  assert.deepEqual(page.log, ['ask', 'subscribe']);
  assert.deepEqual(host.requests('POST /api/push/subscribe').at(-1).body,
    {endpoint: 'https://web.push.apple.com/new', keys: {p256dh: 'p256', auth: 'auth'}});
  assert.equal(globalThis.localStorage.getItem('aterus.push'), 'on');
  assert.equal(host.$('push-options').hidden, false);
  assert.equal(host.$('push-enable').hidden, true);
  assert.equal(host.$('push-test').hidden, false);
  assert.match(host.$('push-status').textContent, /^On/);

  // ---- A refused permission sends nothing and says how to change it.
  const refused = browser({answer: 'denied'});
  globalThis.localStorage.removeItem('aterus.push');
  host.route({'GET /api/push': () => off});
  await push.showPush();
  const before = host.requests('POST /api/push/subscribe').length;
  await host.$('push-enable').onclick();
  assert.deepEqual(refused.log, ['ask']);
  assert.equal(host.requests('POST /api/push/subscribe').length, before);
  assert.match(host.$('push-error').textContent, /not allowed/);
  assert.equal(globalThis.localStorage.getItem('aterus.push'), null);

  // ---- Lock-screen details and quiet hours: sent with the phone's time zone offset.
  browser({permission: 'granted', existing: null});
  const on = {...off, subscribed: true};
  host.route({'GET /api/push': () => on, 'POST /api/push/settings': ({body}) => ({...on, ...body})});
  await push.showPush();
  host.$('push-show-text').checked = true;
  await host.$('push-show-text').onchange();
  const zone = new Date().getTimezoneOffset();
  assert.deepEqual(host.requests('POST /api/push/settings').at(-1).body, {show_text: true, quiet_start: null, quiet_end: null, tz: zone});
  host.$('push-quiet').checked = true;
  host.$('push-quiet-start').value = '22:30';
  host.$('push-quiet-end').value = '07:00';
  await host.$('push-quiet').onchange();
  assert.equal(host.$('push-quiet-times').hidden, false);
  assert.deepEqual(host.requests('POST /api/push/settings').at(-1).body, {show_text: true, quiet_start: 1350, quiet_end: 420, tz: zone});
  host.route({'POST /api/push/settings': () => fail(400, 'Quiet hours need a start and an end time that differ.', 'PUSH_SETTINGS_INVALID')});
  host.$('push-quiet-end').value = '22:30';
  await host.$('push-quiet-end').onchange();
  assert.equal(host.$('push-error').textContent, 'Quiet hours need a start and an end time that differ.');
  assert.equal(host.$('push-quiet-end').value, '07:00', 'the fields go back to what the computer kept');

  // ---- Test alert, and its hourly limit.
  host.route({'POST /api/push/test': () => ({ok: true})});
  await host.$('push-test').onclick();
  assert.match(host.$('push-status').textContent, /Test alert sent/);
  host.route({'POST /api/push/test': () => fail(429, 'Three test alerts were sent in the last hour. Try again later.', 'PUSH_TEST_LIMIT')});
  await host.$('push-test').onclick();
  assert.match(host.$('push-error').textContent, /Three test alerts/);

  // ---- Turn off: the browser forgets the subscription too.
  const gone = browser({permission: 'granted'});
  gone.set(gone.subscription(keyBytes(KEY)));
  host.route({'POST /api/push/unsubscribe': () => off});
  globalThis.localStorage.setItem('aterus.push', 'on');
  await host.$('push-disable').onclick();
  assert.deepEqual(gone.log, ['unsubscribe https://web.push.apple.com/new']);
  assert.equal(globalThis.localStorage.getItem('aterus.push'), null);
  assert.equal(host.$('push-options').hidden, true);

  // ---- At launch: sent again (an endpoint can change), never with a prompt, only if turned on here.
  const launch = browser({permission: 'granted'});
  launch.set(launch.subscription(keyBytes(KEY), 'https://web.push.apple.com/again'));
  host.route({'GET /api/push': () => on, 'POST /api/push/subscribe': ({body}) => ({...on, endpoint: body.endpoint})});
  let count = host.requests('POST /api/push/subscribe').length;
  await push.renewPush();
  assert.equal(host.requests('POST /api/push/subscribe').length, count, 'not turned on on this device: nothing sent');
  globalThis.localStorage.setItem('aterus.push', 'on');
  await push.renewPush();
  assert.equal(host.requests('POST /api/push/subscribe').at(-1).body.endpoint, 'https://web.push.apple.com/again');
  assert.deepEqual(launch.log, [], 'no prompt and no new subscription');
  // A new host key (the data folder was reset): the old subscription is replaced.
  const rekey = browser({permission: 'granted'});
  rekey.set(rekey.subscription(new Uint8Array(65).fill(4), 'https://web.push.apple.com/old'));
  await push.renewPush();
  assert.deepEqual(rekey.log, ['unsubscribe https://web.push.apple.com/old', 'subscribe']);
  // Permission taken back in the phone's settings: nothing is sent.
  browser({permission: 'denied'});
  count = host.requests('POST /api/push/subscribe').length;
  await push.renewPush();
  assert.equal(host.requests('POST /api/push/subscribe').length, count);

  // ---- Sign out forgets this device's subscription in the browser.
  const leaving = browser({permission: 'granted'});
  leaving.set(leaving.subscription(keyBytes(KEY)));
  await push.forgetPush();
  assert.deepEqual(leaving.log, ['unsubscribe https://web.push.apple.com/new']);
  assert.equal(globalThis.localStorage.getItem('aterus.push'), null);

  // ---- A tap on an alert: open the one session that needs an answer.
  const tapper = browser({permission: 'granted'});
  const doc = {};
  globalThis.document.visibilityState = 'visible';
  globalThis.document.addEventListener = (type, fn) => { (doc[type] ||= []).push(fn); };
  setGlobal('location', {hash: '#/sessions'});
  push.bindPushTaps();
  const tap = session => tapper.listeners.message.forEach(fn => fn({data: {type: 'ATERUS_PUSH_TAP', session}}));
  host.route({'GET /api/attention': () => ({sessions: [{id: 'aaa111', agent: 'codex', kind: 'question', since: 1}]})});
  tap('bbb222');
  await tick();
  assert.equal(globalThis.location.hash, '#/sessions/aaa111', 'exactly one question: that session');
  host.route({'GET /api/attention': () => ({sessions: [{id: 'aaa111'}, {id: 'bbb222'}]})});
  tap('bbb222');
  await tick();
  assert.equal(globalThis.location.hash, '#/sessions/bbb222', 'several: the tapped one if still waiting');
  host.route({'GET /api/attention': () => ({sessions: [{id: 'aaa111'}, {id: 'ccc333'}]})});
  tap('bbb222');
  await tick();
  assert.equal(globalThis.location.hash, '#/sessions', 'otherwise the list');
  // While hidden, wait for the page to show.
  globalThis.document.visibilityState = 'hidden';
  host.route({'GET /api/attention': () => ({sessions: [{id: 'aaa111'}]})});
  tap('zzz999');
  await tick();
  assert.equal(globalThis.location.hash, '#/sessions');
  globalThis.document.visibilityState = 'visible';
  doc.visibilitychange.forEach(fn => fn());
  await tick();
  assert.equal(globalThis.location.hash, '#/sessions/aaa111');
  // A test alert names no session (nor does a bad id): the list, even with one session waiting.
  tap('../evil');
  await tick();
  assert.equal(globalThis.location.hash, '#/sessions');
  tap('');
  await tick();
  assert.equal(globalThis.location.hash, '#/sessions');
  // If the computer does not answer, the tap is kept for the next time the page shows.
  host.route({'GET /api/attention': () => fail(503, 'Busy', 'BUSY')});
  tap('aaa111');
  await tick();
  assert.equal(globalThis.location.hash, '#/sessions');
  host.route({'GET /api/attention': () => ({sessions: [{id: 'aaa111'}]})});
  doc.visibilitychange.forEach(fn => fn());
  await tick();
  assert.equal(globalThis.location.hash, '#/sessions/aaa111');
  // Other messages are ignored.
  tapper.listeners.message.forEach(fn => fn({data: {type: 'OTHER'}}));
  await tick();

  console.log('PASS: notifications on this device: Home Screen and support checks, permission only on a tap, subscribe, lock-screen details and quiet hours with time zone, test limit, turn off, renewal at launch without a prompt, new host key, sign-out, jump after a tap (fixtures only)');
})().catch(error => { console.error(error); process.exit(1); });
