// Starting the app when the computer can't be reached: the phone must not look signed out,
// and raw browser errors ("Failed to fetch") never reach the page. Fixtures only.
const assert = require('node:assert/strict');
const {createHost, fail, load, tick} = require('./fixtures/dom.cjs');

function setGlobal(name, value) {
  Object.defineProperty(globalThis, name, {value, configurable: true, writable: true});
}

function fakeTimers() {
  const tasks = [];
  setGlobal('setTimeout', (fn, ms) => { tasks.push({fn, ms}); return tasks.length; });
  setGlobal('clearTimeout', id => { if (tasks[id - 1]) tasks[id - 1].cancelled = true; });
  return {
    pending: () => tasks.filter(task => !task.cancelled && !task.ran),
    async runNext() {
      const task = tasks.find(item => !item.cancelled && !item.ran);
      task.ran = true;
      task.fn();
      await tick();
    },
  };
}

const RAW = /Failed to fetch|NetworkError|Load failed|TypeError/;

(async () => {
  const h = createHost();
  const {api, onUnauthorized} = await load('api.js');
  const {bootFailed} = await load('views/auth.js');
  const windowListeners = {};
  setGlobal('addEventListener', (type, fn) => { (windowListeners[type] ||= []).push(fn); });
  setGlobal('navigator', {onLine: true});
  Math.random = () => 0.5;

  // The network is down: fetch rejects with the browser's own TypeError.
  setGlobal('fetch', async () => { throw new TypeError('Failed to fetch'); });
  await assert.rejects(api('/api/state'), error => {
    assert.equal(error.code, 'UNREACHABLE');
    assert.equal(error.status, 0);
    assert.doesNotMatch(error.message, RAW);
    assert.match(error.message, /reach Aterus on your computer/);
    return true;
  });

  // A tunnel or proxy answered with an HTML error page instead of JSON.
  setGlobal('fetch', async () => ({ok: false, status: 502, json: async () => { throw new SyntaxError('Unexpected token <'); }}));
  await assert.rejects(api('/api/state'), error => {
    assert.equal(error.code, 'UNREACHABLE');
    assert.doesNotMatch(error.message, /Unexpected token|SyntaxError/);
    return true;
  });

  // A 401 still signs out, exactly as before.
  let signedOut = 0;
  onUnauthorized(() => signedOut++);
  setGlobal('fetch', async () => ({ok: false, status: 401, json: async () => ({error: 'Pair this device to continue', code: 'UNPAIRED'})}));
  await assert.rejects(api('/api/state'), error => error.status === 401);
  assert.equal(signedOut, 1);

  // Boot failed because the computer can't be reached: show "Can't reach your computer",
  // never the pairing form, and retry by itself.
  {
    const timers = fakeTimers();
    let attempts = 0;
    let succeed = false;
    const retry = async () => {
      attempts++;
      if (!succeed) throw Object.assign(new Error("Couldn't reach Aterus on your computer."), {code: 'UNREACHABLE', status: 0});
    };
    bootFailed(Object.assign(new Error("Couldn't reach Aterus on your computer."), {code: 'UNREACHABLE', status: 0}), retry);
    assert.equal(h.$('unreachable').classList.contains('hidden'), false, 'the unreachable screen shows');
    assert.equal(h.$('auth').classList.contains('hidden'), true, 'the pairing form stays hidden');
    assert.equal(h.$('shell').classList.contains('hidden'), true);
    assert.equal(h.$('auth-error').textContent, '', 'no sign-in error is shown');
    assert.match(h.$('unreachable-detail').textContent, /isn't answering/);
    assert.match(h.$('unreachable-status').textContent, /Trying again in 1 s/);
    assert.doesNotMatch(h.$('unreachable').text, RAW);
    assert.equal(timers.pending().length, 1, 'one automatic retry is planned');

    // The automatic retry fails again: back off (2 s), still one plan.
    await timers.runNext();
    assert.equal(attempts, 1);
    assert.match(h.$('unreachable-status').textContent, /Trying again in 2 s/);
    assert.equal(timers.pending().length, 1);

    // "Retry now" tries at once and cancels the plan.
    succeed = true;
    h.$('unreachable-retry').onclick();
    await tick();
    assert.equal(attempts, 2);
    assert.equal(h.$('unreachable').classList.contains('hidden'), true, 'hidden once the computer answers');
    assert.equal(timers.pending().length, 0, 'no retry left planned');
  }

  // The network coming back retries at once.
  {
    const timers = fakeTimers();
    let attempts = 0;
    bootFailed(Object.assign(new Error('x'), {code: 'UNREACHABLE', status: 0}), async () => { attempts++; });
    for (const fn of windowListeners.online || []) fn({type: 'online'});
    await tick();
    assert.equal(attempts, 1);
    assert.equal(h.$('unreachable').classList.contains('hidden'), true);
    assert.equal(timers.pending().length, 0);
    for (const fn of windowListeners.online || []) fn({type: 'online'});
    await tick();
    assert.equal(attempts, 1, 'the online event does nothing once the screen is gone');
  }

  // The host answered with a server error: same screen, a different explanation.
  {
    fakeTimers();
    bootFailed(Object.assign(new Error('Internal error. Check the local service.'), {code: 'INTERNAL', status: 500}), async () => {});
    assert.equal(h.$('unreachable').classList.contains('hidden'), false);
    assert.match(h.$('unreachable-detail').textContent, /had a problem/);
  }

  // Not paired (401) or a rejected owner link (403): the sign-in screen, with its message.
  for (const [status, message] of [[401, 'Pair this device to continue'], [403, 'Invalid owner token. Use the startup URL printed on the Mac.']]) {
    fakeTimers();
    bootFailed(Object.assign(new Error(message), {code: 'X', status}), async () => {});
    assert.equal(h.$('auth').classList.contains('hidden'), false);
    assert.equal(h.$('unreachable').classList.contains('hidden'), true);
    assert.equal(h.$('auth-error').textContent, message);
  }

  console.log('reach tests passed');
})().catch(error => { console.error(error); process.exit(1); });
