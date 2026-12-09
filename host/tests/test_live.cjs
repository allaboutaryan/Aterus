// Live output (Server-Sent Events) and connection states, against a fake DOM, a fake
// EventSource and a fake clock. Fixtures only: no browser, network, tunnel or real agent.
const assert = require('node:assert/strict');
const {createHost, fail, load, tick} = require('./fixtures/dom.cjs');

function setGlobal(name, value) {
  Object.defineProperty(globalThis, name, {value, configurable: true, writable: true});
}

// A clock the test moves by hand. Timers run in time order; nothing runs on its own.
function fakeClock() {
  let now = 1_000_000;
  let next = 0;
  const tasks = new Map();
  const add = (fn, ms, every) => { const id = ++next; tasks.set(id, {at: now + Math.max(0, ms || 0), fn, every}); return id; };
  setGlobal('setTimeout', (fn, ms) => add(fn, ms, 0));
  setGlobal('setInterval', (fn, ms) => add(fn, ms, Math.max(1, ms || 1)));
  setGlobal('clearTimeout', id => tasks.delete(id));
  setGlobal('clearInterval', id => tasks.delete(id));
  Date.now = () => now;
  return {
    get now() { return now; },
    intervals: () => [...tasks.values()].filter(task => task.every),
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        const due = [...tasks.entries()].filter(([, task]) => task.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        const [id, task] = due;
        now = task.at;
        if (task.every) task.at += task.every; else tasks.delete(id);
        task.fn();
        await tick();
      }
      now = end;
      await tick();
    },
  };
}

// EventSource stand-in: records every stream the page opens and lets the test send events.
class FakeEventSource {
  static opened = [];
  constructor(url) {
    this.url = url;
    this.listeners = {};
    this.closed = false;
    FakeEventSource.opened.push(this);
  }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  close() { this.closed = true; }
  emit(type, data = '{}', lastEventId = '') {
    for (const fn of this.listeners[type] || []) fn({type, data, lastEventId});
  }
  fail() { this.onerror?.({type: 'error'}); }
}
const latest = () => FakeEventSource.opened.at(-1);
const b64 = text => Buffer.from(text).toString('base64');
const written = terminal => terminal.written.map(bytes => Buffer.from(bytes).toString()).join('');

const SESSION = {id: 's1', agent: 'claude', title: 'Fix the build', cwd: '/w', state: 'running', created: 1767225600};
const state = (extra = {}) => ({
  owner: true, device: 'This computer', workspace: '/w', instance: 'aaaa000000000001', sessions: [SESSION],
  agents: [{id: 'claude', name: 'Claude Code', installed: true, version: '2.1.0', readiness: 'unverified'}],
  ...extra,
});

// Records every text a live region is given, so tests prove it speaks only on change.
function spoken(node) {
  const said = [];
  let text = '';
  Object.defineProperty(node, 'textContent', {get: () => text, set: value => { text = value; said.push(value); }, configurable: true});
  return said;
}

let store = null;  // the app's shared store, loaded below

function setup({eventSource = true} = {}) {
  const h = createHost();
  store.state = state();
  const clock = fakeClock();
  FakeEventSource.opened = [];
  setGlobal('EventSource', eventSource ? FakeEventSource : undefined);
  const windowListeners = {};
  setGlobal('addEventListener', (type, fn) => { (windowListeners[type] ||= []).push(fn); });
  setGlobal('navigator', {onLine: true});
  Math.random = () => 0.5;  // jitter factor of exactly 1, so delays read as the plain schedule
  h.fire = async type => { for (const fn of windowListeners[type] || []) fn({type}); await tick(); };
  h.route({
    'GET /api/state': () => state(),
    'GET /api/agent-controls': () => ({login: true, variant: 'standard'}),
    'GET /api/output': ({query}) => ({data: '', offset: Number(query.get('offset')), state: 'running', hint: ''}),
  });
  return {h, clock};
}

(async () => {
  ({store} = await load('store.js'));
  const connection = await load('connection.js');
  const {onUnauthorized} = await load('api.js');
  const {refresh} = await load('views/workspace.js');
  const {closeTerminal, openTerminal, terminalState: view} = await load('views/terminal.js');
  let unauthorized = 0;
  onUnauthorized(() => { unauthorized++; closeTerminal(); connection.stopConnection(); });

  // ---------------- Live output ----------------

  // A running session streams: one EventSource at the consumed offset, no output polling.
  {
    const {h, clock} = setup();
    await openTerminal(SESSION);
    assert.equal(FakeEventSource.opened.length, 1, 'one stream opened');
    assert.equal(latest().url, '/api/output/stream?id=s1&offset=0');
    assert.equal(h.requests('GET /api/output').length, 0, 'no output polling while streaming');
    assert.equal(clock.intervals().length, 0, 'no polling timer while streaming');

    latest().emit('ping');
    latest().emit('output', b64('hello '), '6');
    latest().emit('output', b64('world'), '11');
    await tick();
    assert.equal(written(view.terminal), 'hello world', 'output is written in order');
    assert.equal(view.offset, 11, 'the offset follows the last consumed event');

    latest().emit('state', JSON.stringify({state: 'stopped'}));
    await tick();
    assert.equal(view.selected.state, 'stopped');
    assert.equal(h.$('terminal-input').disabled, true, 'a stopped session disables input');
    closeTerminal();
  }

  // The offset only advances once xterm has consumed the bytes, and writes never overlap.
  {
    setup();
    await openTerminal(SESSION);
    const pending = [];
    view.terminal.write = (bytes, done) => { view.terminal.written.push(bytes); pending.push(done); };
    latest().emit('output', b64('one'), '3');
    latest().emit('output', b64('two'), '6');
    await tick();
    assert.equal(pending.length, 1, 'the second chunk waits for the first to be consumed');
    assert.equal(view.offset, 0, 'nothing is consumed yet');
    pending.shift()();
    await tick();
    assert.equal(view.offset, 3);
    assert.equal(pending.length, 1);
    pending.shift()();
    await tick();
    assert.equal(view.offset, 6);
    closeTerminal();
  }

  // A dropped stream: close it, ask /api/state once, then resume from the consumed offset with backoff.
  {
    const {h, clock} = setup();
    await openTerminal(SESSION);
    const first = latest();
    first.emit('output', b64('abcde'), '5');
    await tick();
    const before = h.requests('GET /api/state').length;
    first.fail();
    await tick();
    assert.equal(first.closed, true, 'the page closes the stream itself (no automatic browser retry)');
    assert.equal(h.requests('GET /api/state').length, before + 1, 'one normal request tells signed-out from network trouble');
    assert.equal(FakeEventSource.opened.length, 1, 'no instant reconnect');
    assert.match(h.$('terminal-error').textContent, /reconnecting/i);
    await clock.advance(999);
    assert.equal(FakeEventSource.opened.length, 1);
    await clock.advance(1);
    assert.equal(FakeEventSource.opened.length, 2, 'reconnects after the 1 s backoff');
    assert.equal(latest().url, '/api/output/stream?id=s1&offset=5', 'resumes after the last consumed byte');
    latest().emit('ping');
    await tick();
    assert.equal(h.$('terminal-error').textContent, '', 'the reconnect notice clears once events flow again');
    closeTerminal();
  }

  // Three drops in a row with the host reachable: the session falls back to polling.
  {
    const {h, clock} = setup();
    await openTerminal(SESSION);
    latest().fail(); await tick(); await clock.advance(1000);
    latest().fail(); await tick(); await clock.advance(2000);
    assert.equal(FakeEventSource.opened.length, 3);
    latest().fail(); await tick();
    assert.equal(latest().closed, true);
    await clock.advance(60_000);
    assert.equal(FakeEventSource.opened.length, 3, 'no more streams for this session');
    assert(h.requests('GET /api/output').length > 0, 'polling took over');
    assert.equal(clock.intervals().length, 1, 'one polling timer');
    closeTerminal();
  }

  // A stream that delivered output resets the drop count, so one that drops now and then keeps streaming.
  {
    const {h, clock} = setup();
    await openTerminal(SESSION);
    for (let i = 0; i < 5; i++) {
      latest().emit('output', b64('x'), String(i + 1));
      await tick();
      latest().fail(); await tick();
      await clock.advance(1000);
    }
    assert.equal(FakeEventSource.opened.length, 6);
    assert.equal(h.requests('GET /api/output').length, 0, 'still streaming');
    closeTerminal();
  }

  // So does a stream that stayed open for 30 s.
  {
    const {h, clock} = setup();
    await openTerminal(SESSION);
    for (let i = 0; i < 4; i++) {
      latest().emit('ping');
      await clock.advance(30_000);
      latest().fail(); await tick();
      await clock.advance(1000);
    }
    assert.equal(FakeEventSource.opened.length, 5);
    assert.equal(h.requests('GET /api/output').length, 0, 'still streaming');
    closeTerminal();
  }

  // A stream that only ever pings and then drops (a proxy cutting it) counts as failing: poll after 3.
  {
    const {h, clock} = setup();
    await openTerminal(SESSION);
    for (let i = 0; i < 3; i++) {
      latest().emit('ping');
      latest().fail(); await tick();
      await clock.advance(5000);
    }
    assert.equal(FakeEventSource.opened.length, 3, 'no endless one-second reconnects');
    assert(h.requests('GET /api/output').length > 0, 'polling took over');
    closeTerminal();
  }

  // A malformed event is treated like a drop, never an uncaught error.
  {
    const {h} = setup();
    await openTerminal(SESSION);
    const source = latest();
    source.emit('state', 'not json');
    await tick();
    assert.equal(source.closed, true);
    assert.equal(h.requests('GET /api/state').length, 1, 'probed like any drop');
    closeTerminal();
  }

  // Buffering: no event at all within 20 s of opening closes the stream and polls instead.
  {
    const {h, clock} = setup();
    await openTerminal(SESSION);
    const source = latest();
    await clock.advance(19_999);
    assert.equal(source.closed, false);
    await clock.advance(1);
    assert.equal(source.closed, true, 'a silent stream is closed');
    assert(h.requests('GET /api/output').length > 0, 'and polling serves the session');
    await clock.advance(60_000);
    assert.equal(FakeEventSource.opened.length, 1, 'no new stream for this session');
    closeTerminal();
  }

  // Any event (a ping is enough) within 20 s keeps the stream.
  {
    const {h, clock} = setup();
    await openTerminal(SESSION);
    await clock.advance(5000);
    latest().emit('ping');
    await clock.advance(60_000);
    assert.equal(latest().closed, false);
    assert.equal(h.requests('GET /api/output').length, 0);
    closeTerminal();
  }

  // Signed out: the probe answers 401, the pairing screen takes over and nothing retries.
  {
    const {h, clock} = setup();
    await openTerminal(SESSION);
    h.route({'GET /api/state': () => fail(401, 'Not paired', 'UNAUTHORIZED')});
    unauthorized = 0;
    latest().fail();
    await tick();
    assert.equal(unauthorized, 1, 'the 401 goes to the sign-in screen');
    await clock.advance(120_000);
    assert.equal(FakeEventSource.opened.length, 1, 'no reconnect after a 401');
    assert.equal(h.requests('GET /api/state').length, 1, 'no retry loop');
    assert.equal(h.requests('GET /api/output').length, 0, 'no polling either');
  }

  // The host's signed-out event ends the stream the same way.
  {
    const {h, clock} = setup();
    await openTerminal(SESSION);
    h.route({'GET /api/state': () => fail(401, 'Not paired', 'UNAUTHORIZED')});
    unauthorized = 0;
    latest().emit('signed-out');
    await tick();
    assert.equal(latest().closed, true);
    assert.equal(unauthorized, 1);
    await clock.advance(60_000);
    assert.equal(FakeEventSource.opened.length, 1);
  }

  // End: the session finished. Close, read the final state and hint once, never reconnect.
  {
    const {h, clock} = setup();
    h.route({'GET /api/output': () => ({data: '', offset: 4, state: 'failed', hint: 'Install the OpenCode coder.'})});
    await openTerminal(SESSION);
    latest().emit('output', b64('done'), '4');
    latest().emit('state', JSON.stringify({state: 'failed'}));
    latest().emit('end');
    await tick();
    assert.equal(latest().closed, true);
    assert.equal(h.requests('GET /api/output').length, 1, 'one final read');
    assert.match(h.requests('GET /api/output')[0].url, /offset=4$/, 'after everything the stream delivered');
    assert.equal(h.$('terminal-error').textContent, 'Install the OpenCode coder.');
    await clock.advance(60_000);
    assert.equal(FakeEventSource.opened.length, 1, 'a finished session is not reopened');
    assert.equal(h.requests('GET /api/output').length, 1, 'and not polled');
    closeTerminal();
  }

  // Terminal snapshots (read-only attachments) and browsers without EventSource keep polling.
  for (const [session, eventSource] of [[{...SESSION, attachment_kind: 'terminal-view', state: 'viewing'}, true], [SESSION, false]]) {
    const {h, clock} = setup({eventSource});
    await openTerminal(session);
    assert.equal(FakeEventSource.opened.length, 0, 'no stream');
    assert.equal(h.requests('GET /api/output').length, 1, 'first poll');
    assert.equal(clock.intervals().length, 1, 'polling timer');
    closeTerminal();
  }

  // Closing or switching sessions closes the stream and ignores anything late from it.
  {
    const {clock} = setup();
    await openTerminal(SESSION);
    const old = latest();
    await openTerminal({...SESSION, id: 's2', title: 'Other'});
    assert.equal(old.closed, true, 'switching closes the old stream');
    assert.equal(latest().url, '/api/output/stream?id=s2&offset=0');
    old.emit('output', b64('late'), '4');
    old.fail();
    await tick();
    assert.equal(latest().closed, false, 'a late error from the old stream leaves the new one open');
    await clock.advance(60_000);
    assert.equal(written(view.terminal), '', 'late output from the old stream is dropped');
    assert.equal(FakeEventSource.opened.length, 2, 'a late error from the old stream reconnects nothing');
    const current = latest();
    closeTerminal();
    assert.equal(current.closed, true, 'closing the page closes its stream');
    await clock.advance(60_000);
    assert.equal(FakeEventSource.opened.length, 2);
  }

  // Network trouble during a stream: wait for the connection to come back, then resume.
  {
    const {h, clock} = setup();
    await refresh();
    connection.startConnection(refresh);
    await openTerminal(SESSION);
    latest().emit('output', b64('abc'), '3');
    await tick();
    h.route({'GET /api/state': () => { throw new TypeError('Failed to fetch'); }});
    latest().fail();
    await tick();
    assert.equal(h.$('connection-state').textContent, 'Reconnecting', 'the stream reports trouble at once');
    await clock.advance(30_000);
    assert.equal(FakeEventSource.opened.length, 1, 'no stream retries while the host is unreachable');
    h.route({'GET /api/state': () => state()});
    await clock.advance(30_000);
    assert.equal(h.$('connection-state').textContent, 'Online');
    assert.equal(FakeEventSource.opened.length, 2, 'the stream resumes once the connection is back');
    assert.equal(latest().url, '/api/output/stream?id=s1&offset=3');
    closeTerminal();
    connection.stopConnection();
  }

  // A brief blip: the probe fails once, but the connection check right after succeeds. Resume anyway.
  {
    const {h, clock} = setup();
    await refresh();
    connection.startConnection(refresh);
    await openTerminal(SESSION);
    latest().emit('output', b64('abc'), '3');
    await tick();
    let failures = 1;
    h.route({'GET /api/state': () => { if (failures-- > 0) throw new TypeError('Failed to fetch'); return state(); }});
    latest().fail();
    await tick();
    await clock.advance(100);
    assert.equal(h.$('connection-state').textContent, 'Online', 'the connection never looked down');
    assert.equal(FakeEventSource.opened.length, 2, 'the waiting stream resumed');
    assert.equal(latest().url, '/api/output/stream?id=s1&offset=3');
    closeTerminal();
    connection.stopConnection();
  }

  // ---------------- Connection states ----------------

  // Online, then reconnecting with a 1, 2, 4, 8, 16, 30 s backoff, and no toast every poll.
  {
    const {h, clock} = setup();
    const said = spoken(h.$('connection-announce'));
    await refresh();
    connection.startConnection(refresh);
    assert.equal(h.$('connection-state').textContent, 'Online');
    assert.equal(h.$('connection-banner').hidden, true);
    await clock.advance(4000);
    assert.equal(h.requests('GET /api/state').length, 2, 'state refreshes every 4 s');

    h.route({'GET /api/state': () => { throw new TypeError('Failed to fetch'); }});
    const at = () => h.requests('GET /api/state').length;
    await clock.advance(4000);
    assert.equal(h.$('connection-state').textContent, 'Reconnecting');
    assert.equal(h.$('connection-banner').hidden, false);
    assert.equal(h.$('connection-retry').hidden, false, 'Retry now is offered');
    assert.match(h.$('connection-message').textContent, /Reconnecting… retrying in 1 s/);
    const gaps = [];
    for (let i = 0; i < 7; i++) {
      const start = clock.now, count = at();
      while (at() === count) await clock.advance(100);
      gaps.push(Math.round((clock.now - start) / 1000));
    }
    assert.deepEqual(gaps, [1, 2, 4, 8, 16, 30, 30], 'backoff doubles up to 30 s');
    assert.equal(h.$('toast').textContent, '', 'no toast for each failed poll');

    // The countdown updates in the banner; the live region spoke once for the whole outage.
    const quiet = said.length;
    await clock.advance(10_000);
    assert.match(h.$('connection-message').textContent, /retrying in 20 s/);
    assert.equal(said.length, quiet, 'the countdown never goes through the live region');
    assert.equal(said.filter(text => /reconnecting/i.test(text)).length, 1, 'reconnecting is announced once');

    // Retry now tries at once; success returns to online and says so once.
    h.route({'GET /api/state': () => state()});
    const count = at();
    await h.$('connection-retry').onclick();
    await tick();
    assert.equal(at(), count + 1, 'Retry now asks the host immediately');
    assert.equal(h.$('connection-state').textContent, 'Online');
    assert.equal(h.$('connection-banner').hidden, true);
    assert.equal(said.at(-1), 'Connected to Aterus again.');
    await clock.advance(4000);
    assert.equal(at(), count + 2, 'back to the normal 4 s refresh');
    connection.stopConnection();
  }

  // Jitter spreads retries but never past 30 s.
  {
    const {h, clock} = setup();
    await refresh();
    connection.startConnection(refresh);
    h.route({'GET /api/state': () => { throw new TypeError('Failed to fetch'); }});
    Math.random = () => 0.999;
    await clock.advance(4000);
    const times = [];
    let count = h.requests('GET /api/state').length;
    for (let i = 0; i < 8; i++) {
      const start = clock.now;
      while (h.requests('GET /api/state').length === count) await clock.advance(100);
      count = h.requests('GET /api/state').length;
      times.push(clock.now - start);
    }
    assert(times[0] > 1000 && times[0] <= 1300, 'the first retry is jittered: ' + times[0]);
    assert(times.every(ms => ms <= 30_000), 'never more than 30 s: ' + times);
    connection.stopConnection();
  }

  // Offline: says so, waits for the network and retries the moment it is back.
  {
    const {h, clock} = setup();
    const said = spoken(h.$('connection-announce'));
    await refresh();
    connection.startConnection(refresh);
    globalThis.navigator.onLine = false;
    h.route({'GET /api/state': () => { throw new TypeError('Failed to fetch'); }});
    await h.fire('offline');
    assert.equal(h.$('connection-state').textContent, 'Offline');
    assert.equal(h.$('connection-banner').hidden, false);
    assert.equal(h.$('connection-message').textContent, "You're offline. Aterus reconnects when the network is back.");
    assert.equal(h.$('connection-retry').hidden, true, 'no Retry now while the device is offline');
    await clock.advance(10_000);
    assert.equal(h.$('connection-state').textContent, 'Offline', 'a failed poll while offline stays offline');
    globalThis.navigator.onLine = true;
    h.route({'GET /api/state': () => state()});
    const count = h.requests('GET /api/state').length;
    await h.fire('online');
    assert.equal(h.requests('GET /api/state').length, count + 1, 'retries as soon as the network is back');
    assert.equal(h.$('connection-state').textContent, 'Online');
    assert.equal(said.filter(text => /offline/i.test(text)).length, 1, 'offline is announced once');
    connection.stopConnection();
  }

  // Signed out: a 401 stops the loop; the sign-in screen explains it.
  {
    const {h, clock} = setup();
    await refresh();
    connection.startConnection(refresh);
    h.route({'GET /api/state': () => fail(401, 'Not paired', 'UNAUTHORIZED')});
    unauthorized = 0;
    await clock.advance(4000);
    assert.equal(unauthorized, 1);
    await clock.advance(300_000);
    assert.equal(h.requests('GET /api/state').length, 2, 'no retry loop after a 401');
    assert.equal(h.$('connection-banner').hidden, true, 'no reconnecting banner for a signed-out device');
  }

  // Host restarted: a new instance id shows a banner once, tells listeners, and can be dismissed.
  {
    const {h, clock} = setup();
    const said = spoken(h.$('connection-announce'));
    let reconnects = 0;
    connection.onReconnect(() => { reconnects++; });
    await refresh();
    connection.startConnection(refresh);
    await clock.advance(8000);
    assert.equal(h.$('connection-banner').hidden, true, 'the same instance is not a restart');
    assert.equal(reconnects, 0);
    h.route({'GET /api/state': () => state({instance: 'bbbb000000000002', sessions: [{...SESSION, state: 'interrupted'}]})});
    await clock.advance(4000);
    const text = 'Aterus restarted on your computer. Sessions that were running were interrupted.';
    assert.equal(h.$('connection-banner').hidden, false);
    assert.equal(h.$('connection-message').textContent, text);
    assert.equal(h.$('connection-retry').hidden, true);
    assert.equal(h.$('connection-dismiss').hidden, false);
    assert.equal(said.at(-1), text);
    assert.equal(reconnects, 1, 'open views refresh after a restart');
    await clock.advance(8000);
    assert.equal(said.filter(item => item === text).length, 1, 'announced once');
    h.$('connection-dismiss').onclick();
    assert.equal(h.$('connection-banner').hidden, true);
    await clock.advance(8000);
    assert.equal(h.$('connection-banner').hidden, true, 'stays dismissed');
    connection.stopConnection();
  }

  // Stopping (sign-out, pairing screen) cancels every pending check.
  {
    const {h, clock} = setup();
    await refresh();
    connection.startConnection(refresh);
    connection.stopConnection();
    await clock.advance(120_000);
    assert.equal(h.requests('GET /api/state').length, 1);
  }

  console.log('PASS: live output streams with resume, backoff, 401 probe, 20 s buffering fallback and polling fallback; connection states online, reconnecting, offline, signed out and host restarted (fixtures only)');
})().catch(error => { console.error(error); process.exit(1); });
