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
    'GET /api/output': ({query}) => ({data: '', offset: Number(query.get('offset')), state: 'running', problem: ''}),
  });
  const location = {pathname: '/', search: '', hash: ''};
  setGlobal('location', location);
  setGlobal('history', {
    replaceState(_, __, url) { location.hash = url.includes('#') ? url.slice(url.indexOf('#')) : ''; },
    pushState(_, __, url) { location.hash = url.slice(url.indexOf('#')); },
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
    // Just past this attempt's backoff (1 s, 2 s, 4 s with the jitter pinned to 1), and no
    // further: a reopened stream left alone for FIRST_EVENT_MS would start polling for that
    // reason instead, which is the next rule down and not what this one is about.
    for (const reopenBy of [1100, 2100, 4100]) {
      latest().emit('ping');
      latest().fail(); await tick();
      await clock.advance(reopenBy);
    }
    assert.equal(FakeEventSource.opened.length, 3, 'no endless one-second reconnects');
    assert(h.requests('GET /api/output').length > 0, 'polling took over');
    closeTerminal();
  }

  // On a connection the host says cannot carry a stream, the page does not open one at all:
  // waiting out the fallback on every open and every reload is what made the terminal look
  // broken on a phone. Polling starts at once, and still starts at once after a reopen.
  {
    const {h, clock} = setup();
    store.state = state({live_output: 'poll'});
    await openTerminal(SESSION);
    assert.equal(FakeEventSource.opened.length, 0, 'no stream over a buffering connection');
    assert(h.requests('GET /api/output').length > 0, 'output arrives by polling from the first moment');
    assert.equal(clock.intervals().length, 1, 'one polling timer');
    closeTerminal();
    await openTerminal(SESSION);
    assert.equal(FakeEventSource.opened.length, 0, 'still no stream after reopening');
    closeTerminal();
  }

  // And the same page on this computer still streams: the flag is about the connection, not
  // the device. A manually configured HTTPS origin is somebody else's proxy and keeps its
  // stream too, which is why the host sends 'stream' for anything but its own Quick Tunnel.
  {
    const {h} = setup();
    store.state = state({live_output: 'stream'});
    await openTerminal(SESSION);
    assert.equal(FakeEventSource.opened.length, 1, 'a stream is opened as usual');
    assert.equal(h.requests('GET /api/output').length, 0, 'no polling while streaming');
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

  // Buffering: no event at all within 3 s of opening closes the stream and polls instead. The
  // host sends a state event as soon as the stream opens, so on a connection that passes one
  // through there is nothing to wait for. This was 20 s, and 20 s is what a phone on a Quick
  // Tunnel sat through, looking at an empty terminal, before anything was drawn.
  {
    const {h, clock} = setup();
    await openTerminal(SESSION);
    const source = latest();
    await clock.advance(2_999);
    assert.equal(source.closed, false);
    await clock.advance(1);
    assert.equal(source.closed, true, 'a silent stream is closed');
    assert(h.requests('GET /api/output').length > 0, 'and polling serves the session');
    await clock.advance(60_000);
    assert.equal(FakeEventSource.opened.length, 1, 'no new stream for this session');
    closeTerminal();
  }

  // Any event (a ping is enough) before that deadline keeps the stream, for good.
  {
    const {h, clock} = setup();
    await openTerminal(SESSION);
    await clock.advance(2000);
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

  // End: the session finished. Close, read the final state and problem once, never reconnect.
  {
    const {h, clock} = setup();
    h.route({'GET /api/output': () => ({data: '', offset: 4, state: 'failed', problem: 'AGENT_SIGN_IN_REQUIRED'})});
    await openTerminal(SESSION);
    latest().emit('output', b64('done'), '4');
    latest().emit('state', JSON.stringify({state: 'failed'}));
    latest().emit('end');
    await tick();
    assert.equal(latest().closed, true);
    assert.equal(h.requests('GET /api/output').length, 1, 'one final read');
    assert.match(h.requests('GET /api/output')[0].url, /offset=4$/, 'after everything the stream delivered');
    assert.equal(h.$('session-problem').hidden, false, 'the final read shows the problem');
    assert.equal(h.$('session-problem-text').textContent, 'Claude Code needs you to sign in.');
    await clock.advance(60_000);
    assert.equal(FakeEventSource.opened.length, 1, 'a finished session is not reopened');
    assert.equal(h.requests('GET /api/output').length, 1, 'and not polled');
    closeTerminal();
  }

  // Too many streams: the host accepts the stream, sends one limit event and closes it.
  // The page polls at once: no /api/state probe, no backoff and no reopening.
  {
    const {h, clock} = setup();
    await openTerminal(SESSION);
    latest().emit('limit', JSON.stringify({code: 'STREAM_LIMIT'}));
    await tick();
    assert.equal(latest().closed, true, 'the limited stream is closed');
    assert.equal(h.requests('GET /api/state').length, 0, 'no probe: the host already answered');
    assert.equal(h.requests('GET /api/output').length, 1, 'polls at once');
    assert.equal(clock.intervals().length, 1, 'and keeps polling');
    assert.notEqual(h.$('terminal-error').textContent, 'Live output paused · reconnecting…');
    latest().fail();  // the browser's own error after the close changes nothing
    await clock.advance(60_000);
    assert.equal(FakeEventSource.opened.length, 1, 'never reopened');
    assert.equal(h.requests('GET /api/state').length, 0);
    closeTerminal();
  }

  // A problem event shows a fixed notice; login agents get a Sign in button that opens
  // the agent's own sign-in in the workspace root. An empty code clears it.
  {
    const {h} = setup();
    const said = spoken(h.$('session-problem-text'));
    h.route({'POST /api/sessions': () => ({...SESSION, id: 's2', title: 'Claude Code sign-in'})});
    await openTerminal(SESSION);
    assert.equal(h.$('session-problem').hidden, true, 'no problem, no notice');
    latest().emit('problem', JSON.stringify({code: 'AGENT_SIGN_IN_REQUIRED'}));
    await tick();
    assert.equal(h.$('session-problem').hidden, false);
    assert.equal(h.$('session-problem-text').textContent, 'Claude Code needs you to sign in.');
    const action = h.$('session-problem-action');
    assert.equal(action.hidden, false);
    assert.equal(action.textContent, 'Sign in to Claude Code');
    const handler = action.onclick;
    latest().emit('problem', JSON.stringify({code: 'AGENT_SIGN_IN_REQUIRED'}));
    await tick();
    assert.equal(said.filter(text => text).length, 1, 'the same problem is announced once');
    assert.equal(action.onclick, handler, 'and the notice is not rebuilt under a focused button');
    await action.onclick();
    await tick();
    assert.deepEqual(h.requests('POST /api/sessions').at(-1).body,
      {agent: 'claude', cwd: '/w', title: 'Claude Code sign-in', kind: 'login'});
    assert.equal(view.selected.id, 's2', 'the sign-in terminal opens');
    assert.equal(h.$('session-problem').hidden, true, 'a new session starts without the old notice');
    latest().emit('problem', JSON.stringify({code: 'AGENT_SIGN_IN_REQUIRED'}));
    await tick();
    latest().emit('problem', JSON.stringify({code: ''}));
    await tick();
    assert.equal(h.$('session-problem').hidden, true, 'cleared once the agent no longer shows it');
    // A malformed or unknown problem never shows raw text.
    latest().emit('problem', JSON.stringify({code: '<b>/Users/someone</b>'}));
    await tick();
    assert.equal(h.$('session-problem').hidden, true);
    closeTerminal();
  }

  // Leaving the session while Sign in is starting: the new session is not forced open.
  {
    const {h} = setup();
    let answer;
    h.route({'POST /api/sessions': () => new Promise(resolve => { answer = resolve; })});
    await openTerminal(SESSION);
    latest().emit('problem', JSON.stringify({code: 'AGENT_SIGN_IN_REQUIRED'}));
    await tick();
    const clicked = h.$('session-problem-action').onclick();
    await tick();
    closeTerminal();
    answer({...SESSION, id: 's3', title: 'Claude Code sign-in'});
    await clicked;
    await tick();
    assert.equal(view.selected, null, 'no session is opened after leaving');
  }

  // Chat sign-in agents (Gemini, Pi) are told what to type in the session; no button.
  {
    const {h} = setup();
    store.state.agents.push({id: 'gemini', name: 'Gemini', installed: true, version: '1', readiness: 'unverified'});
    await openTerminal({...SESSION, agent: 'gemini'});
    latest().emit('problem', JSON.stringify({code: 'AGENT_SIGN_IN_REQUIRED'}));
    await tick();
    assert.match(h.$('session-problem-text').textContent, /Type \/auth in this session/);
    assert.equal(h.$('session-problem-action').hidden, true);
    closeTerminal();
    assert.equal(h.$('session-problem').hidden, true, 'closing the session clears the notice');
  }

  // Polling reads the problem from /api/output too.
  {
    const {h} = setup({eventSource: false});
    h.route({'GET /api/output': () => ({data: '', offset: 0, state: 'running', problem: 'AGENT_SIGN_IN_REQUIRED'})});
    await openTerminal(SESSION);
    assert.equal(h.$('session-problem-text').textContent, 'Claude Code needs you to sign in.');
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

  // A host that accepts the poll and then answers nothing at all -- a tunnel still standing in
  // front of a computer that has gone. Without a deadline the page would say "Online" for ever.
  {
    const {h, clock} = setup();
    await refresh();
    connection.startConnection(refresh);
    assert.equal(h.$('connection-state').textContent, 'Online');
    let answered = 0;
    h.route({'GET /api/state': () => new Promise(() => { answered++; })});
    await clock.advance(4000);
    assert.equal(answered, 1, 'the poll went out and is waiting');
    // A slow answer is given room: nothing is declared lost before the deadline.
    await clock.advance(9000);
    assert.equal(h.$('connection-state').textContent, 'Online', 'a slow host is not called lost');
    assert.equal(h.$('connection-banner').hidden, true);
    await clock.advance(1000);
    await tick();
    assert.equal(h.$('connection-state').textContent, 'Reconnecting', 'a poll that never answers is a lost host');
    assert.equal(h.$('connection-banner').hidden, false);
    assert.match(h.$('connection-message').textContent, /Can't reach Aterus on your computer/);
    // And the loop keeps running rather than wedging: it recovers by itself once answered.
    h.route({'GET /api/state': () => state()});
    await clock.advance(1300);
    await tick();
    assert.equal(h.$('connection-state').textContent, 'Online', 'it comes back on its own');
    assert.equal(h.$('connection-banner').hidden, true);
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
    h.route({'GET /api/state': () => state({instance: 'bbbb000000000002', sessions: [
      {...SESSION, state: 'interrupted'}, {...SESSION, id: 's2', state: 'stopped'}]})});
    await clock.advance(4000);
    // True for a clean stop and for a crash; each card then shows its session's real state.
    const text = 'Aterus restarted on your computer. Sessions that were running have stopped.';
    const chips = h.$('sessions').children.flatMap(group => group.children.filter(child => child.classList?.contains('session-row'))).map(row => row.text);
    assert.match(chips[0], /Interrupted/);
    assert.match(chips[1], /Stopped/);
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

  // SP2: while the app is hidden, the state is checked every 30 s (so "Needs you" still
  // arrives) and terminal output is not polled; coming back checks at once.
  {
    const {h, clock} = setup({eventSource: false});
    const documentListeners = {};
    globalThis.document.addEventListener = (type, fn) => { (documentListeners[type] ||= []).push(fn); };
    const visibility = hidden => { globalThis.document.hidden = hidden; (documentListeners.visibilitychange || []).forEach(fn => fn()); };
    globalThis.document.hidden = false;
    await refresh();
    connection.startConnection(refresh);
    await openTerminal(SESSION);
    const states = () => h.requests('GET /api/state').length;
    const outputs = () => h.requests('GET /api/output').length;
    await clock.advance(4000);
    assert.equal(states(), 2, 'every 4 s while visible');
    assert.ok(outputs() > 5, 'output polls every 500 ms while visible');
    visibility(true);
    const [hiddenStates, hiddenOutputs] = [states(), outputs()];
    await clock.advance(29_000);
    assert.equal(states(), hiddenStates, 'no state check for 30 s while hidden');
    assert.equal(outputs(), hiddenOutputs, 'no output polling while hidden');
    await clock.advance(1000);
    assert.equal(states(), hiddenStates + 1, 'one check after 30 s');
    await clock.advance(10_000);
    visibility(false);
    await tick();
    assert.equal(states(), hiddenStates + 2, 'visible again: checked at once');
    await clock.advance(500);
    assert.ok(outputs() > hiddenOutputs, 'output polling resumes');
    await clock.advance(4000);
    assert.equal(states(), hiddenStates + 3, 'and back to every 4 s');
    closeTerminal();
    connection.stopConnection();
    delete globalThis.document.hidden;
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

  console.log('PASS: live output streams with resume, backoff, 401 probe, 3 s buffering fallback, no stream at all where the host says one would be held; connection states online, reconnecting, offline, signed out and host restarted; a poll that is accepted and never answered is given a deadline and then called lost (fixtures only)');
})().catch(error => { console.error(error); process.exit(1); });
