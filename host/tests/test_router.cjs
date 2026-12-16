// Hash router and app shell navigation. Fixtures only.
const assert = require('node:assert/strict');
const {createHost, fail, load, tick} = require('./fixtures/dom.cjs');

function setGlobal(name, value) {
  Object.defineProperty(globalThis, name, {value, configurable: true, writable: true});
}

// A tiny location/history pair: replaceState never fires events; hash assignment does.
function browser(initial) {
  const listeners = {};
  const entries = [];
  const location = {pathname: '/', search: '', _hash: initial};
  Object.defineProperty(location, 'hash', {
    get() { return this._hash; },
    set(value) { this._hash = value.startsWith('#') ? value : '#' + value; entries.push({hash: this._hash, state: null}); history.state = null; (listeners.hashchange || []).forEach(fn => fn()); },
  });
  const history = {
    replaced: [],
    state: null,
    replaceState(state, __, url) {
      const hash = url.includes('#') ? url.slice(url.indexOf('#')) : '';
      location._hash = hash;
      this.state = state ?? null;
      this.replaced.push(url);
    },
    pushState(state, __, url) {
      location._hash = url.slice(url.indexOf('#'));
      this.state = state ?? null;
      entries.push({hash: location._hash, state: this.state});
    },
    backs: 0,
    back() { this.go(-1); },
    // One popstate however many entries are stepped over, as a browser does.
    go(by) {
      this.backs++;
      for (let step = 0; step < Math.abs(by); step++) entries.pop();
      const top = entries.at(-1);
      location._hash = top?.hash || '#/sessions';
      this.state = top?.state ?? null;
      (listeners.popstate || []).forEach(fn => fn());
    },
  };
  setGlobal('location', location);
  setGlobal('history', history);
  setGlobal('window', {addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); }});
  return {location, history, entries, fire: type => (listeners[type] || []).forEach(fn => fn())};
}

(async () => {
  const router = await load('router.js');

  // ---- Parsing: only known routes; secrets fragments are never routes.
  const cases = [
    ['#/sessions', {name: 'sessions', params: {}}],
    ['#/sessions/', {name: 'sessions', params: {}}],
    ['#/sessions/ab12cd', {name: 'session', params: {id: 'ab12cd'}}],
    ['#/devices', {name: 'devices', params: {}}],
    ['#/help', {name: 'help', params: {}}],
    ['#/settings', {name: 'settings', params: {}}],
    ['#/welcome', {name: 'welcome', params: {}}],
    ['#/workspaces', {name: 'workspaces', params: {}}],
    ['#/workspaces/x', {name: 'sessions', params: {}, redirect: true}],
    // Guided setup: each step is an address of its own, so Back and a reload work.
    ['#/welcome/folder', {name: 'welcome', params: {step: 'folder'}}],
    ['#/welcome/agent', {name: 'welcome', params: {step: 'agent'}}],
    ['#/welcome/phone', {name: 'welcome', params: {step: 'phone'}}],
    ['#/welcome/done', {name: 'welcome', params: {step: 'done'}}],
    ['#/welcome/done/', {name: 'welcome', params: {step: 'done'}}],
    ['#/welcome/intro', {name: 'sessions', params: {}, redirect: true}],
    ['#/welcome/x', {name: 'sessions', params: {}, redirect: true}],
    ['#/welcome/../devices', {name: 'sessions', params: {}, redirect: true}],
    ['', {name: 'sessions', params: {}, redirect: true}],
    ['#/', {name: 'sessions', params: {}, redirect: true}],
    ['#/nope', {name: 'sessions', params: {}, redirect: true}],
    ['#/devices/x', {name: 'sessions', params: {}, redirect: true}],
    ['#/sessions/../../etc', {name: 'sessions', params: {}, redirect: true}],
    ['#/sessions/<script>', {name: 'sessions', params: {}, redirect: true}],
    ['#javascript:alert(1)', {name: 'sessions', params: {}, redirect: true}],
  ];
  for (const [hash, expected] of cases) assert.deepEqual(router.parse(hash), expected, hash);
  for (const secret of ['#owner=abc', '#pair=ABCDEF012345', '#x=1&owner=abc', '#pair=1&x=2']) {
    assert.equal(router.parse(secret), null, 'secret fragments are not routes: ' + secret);
  }

  // ---- Shell: pages, nav state, titles and focus.
  const h = createHost();
  const links = ['sessions', 'devices', 'help', 'settings'].map(name => {
    const link = h.$('nav-' + name);
    link.dataset.route = name;
    return link;
  });
  globalThis.document.querySelectorAll = selector => (selector === '[data-route]' ? links : []);
  const seen = [];
  router.onRoute('sessions', () => seen.push('sessions'));
  router.onRoute('devices', () => seen.push('devices'));
  router.onRoute('session', params => seen.push('session:' + params.id));

  // A secret fragment present at start is left alone: no route, no history entry.
  const b = browser('#owner=secret-token');
  router.startRouter();
  assert.deepEqual(seen, []);
  assert.deepEqual(b.history.replaced, []);
  assert.equal(b.entries.length, 0);

  // Once boot has stripped the fragment, an empty hash becomes #/sessions without a new entry.
  b.history.replaceState(null, '', '/');
  router.render();
  assert.equal(b.location.hash, '#/sessions');
  assert.deepEqual(seen, ['sessions']);
  assert.equal(h.$('sessions-page').hidden, false);
  for (const page of ['session', 'devices', 'help', 'settings', 'welcome']) assert.equal(h.$(page + '-page').hidden, true);
  assert.equal(links[0].attributes['aria-current'], 'page');
  assert.equal(links[1].attributes['aria-current'], undefined);
  assert.equal(h.$('page-name').textContent, 'Sessions');
  assert.equal(globalThis.document.activeElement, null, 'the first render does not move focus');

  // Navigation moves focus to the new page heading.
  b.location.hash = '#/devices';
  assert.deepEqual(seen, ['sessions', 'devices']);
  assert.equal(h.$('devices-page').hidden, false);
  assert.equal(h.$('sessions-page').hidden, true);
  assert.equal(links[1].attributes['aria-current'], 'page');
  assert.equal(links[0].attributes['aria-current'], undefined);
  assert.equal(h.$('page-name').textContent, 'Devices');
  assert.equal(globalThis.document.activeElement, h.$('devices-title'));

  b.location.hash = '#/help';
  assert.equal(h.$('help-page').hidden, false);
  assert.equal(globalThis.document.activeElement, h.$('help-title'));
  b.location.hash = '#/settings';
  assert.equal(h.$('settings-page').hidden, false);
  assert.equal(h.$('page-name').textContent, 'Settings');

  // A session route shows the full session page (Sessions stays current) and hands over the id.
  b.location.hash = '#/sessions/s9';
  assert.equal(seen.at(-1), 'session:s9');
  assert.equal(h.$('session-page').hidden, false);
  assert.equal(h.$('sessions-page').hidden, true);
  assert.equal(links[0].attributes['aria-current'], 'page');
  assert.equal(h.$('page-name').textContent, 'Session');
  assert.equal(globalThis.document.activeElement, h.$('session-heading'), 'navigation focuses the session heading');

  // Unknown routes are replaced, not added to history.
  const before = b.entries.length;
  b.location._hash = '#/whatever';
  b.fire('hashchange');
  assert.equal(b.location.hash, '#/sessions');
  assert.equal(b.entries.length, before);

  // reflect() records the current view without running handlers again.
  const calls = seen.length;
  router.reflect('#/sessions/s1');
  assert.equal(b.location.hash, '#/sessions/s1');
  b.fire('popstate');
  assert.equal(seen.length, calls, 'reflecting the current route does not re-render it');
  router.reflect('#/sessions', {replace: true});
  assert.equal(b.location.hash, '#/sessions');

  // Starting twice does not double-register listeners.
  router.startRouter();
  b.location.hash = '#/devices';
  assert.equal(seen.filter(item => item === 'devices').length, 2);
  await tick();

  // ---- Session routes: a link opens the session; Back or Close only closes the view.
  const {store} = await load('store.js');
  const {bindTerminal, showSession, terminalState} = await load('views/terminal.js');
  const s1 = {id: 's1', title: 'Fix tests', agent: 'claude', state: 'running'};
  const s2 = {id: 's2', title: 'Write docs', agent: 'claude', state: 'running'};
  store.state = {
    owner: true,
    agents: [{id: 'claude', name: 'Claude Code', installed: true}],
    sessions: [s1, s2],
  };
  h.route({
    'GET /api/agent-controls': () => ({variant: 'standard', submit: '\r'}),
    'GET /api/output': () => ({data: '', offset: 0, state: 'running'}),
    'POST /api/stop': () => ({}),
    // Older and archived sessions are not in the state; a deep link asks for one.
    'GET /api/session': ({query}) => (query.get('id') === 'old'
      ? {id: 'old', title: 'Last month', agent: 'claude', state: 'exited'} : fail(400, 'Session not found', 'SESSION_NOT_FOUND')),
  });
  bindTerminal({refresh: async () => {}, loadFiles: async () => {}});
  const page = h.$('session-page');
  const open = () => page.hidden === false;
  b.location.hash = '#/sessions/s1'; await tick(); await tick();
  assert.equal(open(), true, 'a session link opens that session');
  assert.equal(terminalState.selected.id, 's1');
  b.location.hash = '#/sessions'; await tick();
  assert.equal(open(), false, 'Back to #/sessions closes the view');
  b.location.hash = '#/sessions/s1'; await tick(); await tick();
  h.$('close-terminal').onclick(); await tick(); await tick();
  assert.equal(b.location.hash, '#/sessions', 'closing the view updates the address');
  assert.equal(h.requests('POST /api/stop').length, 0, 'closing never stops the agent');
  b.location.hash = '#/sessions/gone'; await tick();
  assert.equal(b.location.hash, '#/sessions', 'unknown sessions fall back to the list');
  assert.equal(open(), false);
  assert.equal(h.$('toast').textContent, 'That session is no longer available.');
  b.location.hash = '#/sessions/old'; await tick(); await tick();
  assert.equal(open(), true, 'an older session opens from its link');
  assert.equal(terminalState.selected.id, 'old');
  assert.equal(h.$('session-heading').textContent, 'Last month');
  b.location.hash = '#/sessions'; await tick();

  // Opening from a card pushes one entry; Close goes back instead of adding another,
  // so Back after Close never reopens the session.
  const settle = async () => { for (let i = 0; i < 4; i++) await tick(); };
  b.location.hash = '#/sessions'; await settle();
  const depth = b.entries.length;
  await showSession(s1); await settle();
  assert.equal(b.location.hash, '#/sessions/s1');
  assert.equal(b.entries.length, depth + 1);
  h.$('close-terminal').onclick(); await settle();
  assert.equal(b.history.backs, 1, 'Close returns to the previous entry');
  assert.equal(b.entries.length, depth, 'Close adds no history entry');
  assert.equal(b.location.hash, '#/sessions');
  assert.equal(open(), false);

  // A deep link has no entry of ours to return to: Close replaces it.
  b.location.hash = '#/sessions/s1'; await settle();
  const replaced = b.history.replaced.length;
  h.$('close-terminal').onclick(); await settle();
  assert.equal(b.history.backs, 1);
  assert.equal(b.history.replaced.length, replaced + 1);
  assert.equal(b.location.hash, '#/sessions');

  // Jumping from one open session to another keeps the new one open.
  b.location.hash = '#/sessions/s1'; await settle();
  b.location.hash = '#/sessions/s2'; await settle();
  assert.equal(terminalState.selected?.id, 's2', 'a switch is not undone by the old close event');
  assert.equal(open(), true);
  assert.equal(b.location.hash, '#/sessions/s2');

  // Leaving for another page closes the view without stopping anything.
  b.location.hash = '#/settings'; await settle();
  assert.equal(open(), false, 'non-session routes close the session view');
  assert.equal(terminalState.selected, null);
  assert.equal(b.location.hash, '#/settings');
  assert.equal(h.requests('POST /api/stop').length, 0);

  // Polling the same state rebuilds nothing, so screen readers are not re-told "Running".
  b.location.hash = '#/sessions/s1'; await settle();
  const chip = h.$('terminal-status').children[0];
  let errorWrites = 0;
  const errorBox = h.$('terminal-error');
  let errorText = errorBox.textContent;
  Object.defineProperty(errorBox, 'textContent', {get: () => errorText, set: value => { errorWrites++; errorText = value; }, configurable: true});
  const {pollOutput} = await load('views/terminal.js');
  await pollOutput(); await pollOutput(); await settle();
  assert.equal(h.$('terminal-status').children[0], chip, 'an unchanged state keeps the same status node');
  assert.equal(errorWrites, 0, 'an unchanged message is not rewritten');

  // When the session stops while End session has focus, the button goes and focus moves to
  // the first next step on the ended card.
  h.route({'GET /api/output': () => ({data: '', offset: 0, state: 'stopped'})});
  globalThis.document.activeElement = h.$('stop-session');
  await pollOutput(); await settle();
  assert.equal(h.$('terminal-status').children[0].children[1].textContent, 'Stopped');
  assert.equal(h.$('stop-session').hidden, true);
  assert.equal(globalThis.document.activeElement, h.$('ended-again'), 'focus leaves the hidden End session button');
  h.route({'GET /api/output': () => ({data: '', offset: 0, state: 'running'})});
  b.location.hash = '#/sessions'; await settle();

  // A deep link fills the heading before focus lands on it.
  b.location.hash = '#/settings'; await settle();
  h.$('session-heading').textContent = '';
  b.location.hash = '#/sessions/s2';
  assert.equal(h.$('session-heading').textContent, 'Write docs', 'the heading has text when focused');
  assert.equal(globalThis.document.activeElement, h.$('session-heading'));
  assert.equal(globalThis.document.title, 'Write docs · Aterus');
  await settle();
  b.location.hash = '#/help'; await settle();
  assert.equal(globalThis.document.title, 'Help · Aterus');
  b.location.hash = '#/sessions'; await settle();

  // The notices travel with the session page, so a phone overlay never hides them.
  b.location.hash = '#/sessions/s1'; await settle();
  assert.equal(h.$('session-page').children[0], h.$('app-notices'), 'notices sit at the top of the session page');
  b.location.hash = '#/sessions'; await settle();
  assert.equal(h.$('main').children[0], h.$('app-notices'), 'and return to the top of main');

  // Every way off the session page puts the notices back, and focus never lands on a hidden node.
  b.location.hash = '#/sessions/s1'; await settle();
  h.$('close-terminal').onclick(); await settle();
  assert.equal(h.$('main').children[0], h.$('app-notices'), 'a deep-link Close returns the notices to main');
  assert.equal(globalThis.document.activeElement, h.$('new-session'), 'a deep-link Close focuses New session');
  b.location.hash = '#/sessions/gone'; await settle();
  assert.equal(h.$('main').children[0], h.$('app-notices'), 'an unknown session leaves the notices in main');
  assert.equal(globalThis.document.activeElement, h.$('sessions-title'), 'and focuses the Sessions heading, not the hidden session heading');
  await showSession(s1); await settle();
  assert.equal(h.$('session-page').children[0], h.$('app-notices'), 'opening from a card brings the notices along');
  // A handoff opens its new session in place: one history entry, so Sessions is one Back away.
  const entriesBefore = b.entries.length;
  await showSession(s2); await settle();
  assert.equal(b.entries.length, entriesBefore, 'switching sessions in place adds no history entry');
  assert.equal(b.location.hash, '#/sessions/s2');
  h.$('close-terminal').onclick(); await settle();
  assert.equal(b.location.hash, '#/sessions', 'Sessions is one step back, not the previous session');
  assert.equal(h.$('main').children[0], h.$('app-notices'));

  // Focus returns to whatever opened the session.
  b.location.hash = '#/sessions'; await settle();
  const card = h.$('card-s1');
  globalThis.document.activeElement = card;
  await showSession(s1); await settle();
  assert.equal(globalThis.document.activeElement, h.$('session-heading'), 'opening focuses the session heading');
  h.$('close-terminal').onclick(); await settle();
  assert.equal(globalThis.document.activeElement, card, 'closing returns focus to the opener');
  // If the opener is gone (rebuilt or hidden), focus goes to New session instead of the page top.
  globalThis.document.activeElement = {id: 'card-gone'};
  const realGet = globalThis.document.getElementById;
  globalThis.document.getElementById = id => (id === 'card-gone' ? null : realGet(id));
  await showSession(s1); await settle();
  h.$('close-terminal').onclick(); await settle();
  assert.equal(globalThis.document.activeElement, h.$('new-session'), 'a missing opener falls back to New session');
  globalThis.document.getElementById = realGet;

  // End session asks first; keeping it running sends nothing.
  await showSession(s1); await settle();
  const confirm = h.$('end-dialog');
  await h.$('stop-session').onclick(); await settle();
  assert.equal(confirm.open, true, 'End session asks for confirmation');
  assert.equal(h.requests('POST /api/stop').length, 0);
  h.$('end-cancel').onclick(); await settle();
  assert.equal(confirm.open, false);
  assert.equal(h.requests('POST /api/stop').length, 0, 'Keep running sends nothing');
  await h.$('stop-session').onclick(); await settle();
  await h.$('end-confirm').onclick(); await settle();
  assert.deepEqual(h.requests('POST /api/stop').map(call => call.body), [{id: 's1'}], 'confirming ends exactly this session');
  assert.equal(confirm.open, false);

  // Detaching an attached session leaves the original running, so it needs no confirmation.
  const attached = {id: 's3', title: 'Attached', agent: 'claude', state: 'running', attachment_kind: 'opencode-live'};
  store.state.sessions.push(attached);
  await showSession(attached); await settle();
  assert.equal(h.$('stop-session').textContent, 'Detach');
  await h.$('stop-session').onclick(); await settle();
  assert.equal(confirm.open, false);
  assert.deepEqual(h.requests('POST /api/stop').at(-1).body, {id: 's3'});

  // ---- Asking the host for a session by id: only a definite "no such session" closes the
  // page. A question that got no answer says nothing about whether the session is there, and
  // closing the page on it told the reader their session was gone when nobody knew that.
  const waiting = h.$('session-waiting');
  const lookups = () => h.requests('GET /api/session').length;
  const stops = h.requests('POST /api/stop').length;

  // 1. Gone: the host answers, and its answer is that it has no such session.
  b.location.hash = '#/sessions'; await settle();
  h.$('toast').textContent = '';
  h.route({'GET /api/session': () => fail(400, 'Session not found', 'SESSION_NOT_FOUND')});
  b.location.hash = '#/sessions/vanished'; await settle();
  assert.equal(b.location.hash, '#/sessions', 'a definite not-found closes the page');
  assert.equal(open(), false);
  assert.equal(waiting.hidden, true, 'and says it is gone rather than that it is waiting');
  assert.equal(h.$('toast').textContent, 'That session is no longer available.');

  // 2. Could not ask: the request never reached the host at all.
  h.$('toast').textContent = '';
  h.route({'GET /api/session': () => { throw new Error('Load failed'); }});
  b.location.hash = '#/sessions/asleep'; await settle();
  assert.equal(b.location.hash, '#/sessions/asleep', 'an unanswered question keeps the session page');
  assert.equal(open(), true);
  assert.equal(waiting.hidden, false, 'the page says it is waiting');
  assert.match(h.$('session-waiting-text').textContent, /^Couldn't reach Aterus on your computer\./);
  assert.match(h.$('session-waiting-text').textContent, /untouched/, 'and that the session itself is untouched');
  assert.equal(h.$('session-announce').textContent, h.$('session-waiting-text').textContent, 'a screen reader hears it too');
  assert.equal(h.$('toast').textContent, '', 'nothing claims the session is gone');
  assert.equal(h.$('input-form').hidden, true, 'nothing is typed into a session we have not reached');
  assert.equal(h.requests('POST /api/stop').length, stops, 'and the agent is never touched');

  // 3. The host answered, but with a failure of its own: still no proof the session is gone.
  h.route({'GET /api/session': () => fail(500, 'Something went wrong', 'INTERNAL')});
  b.location.hash = '#/sessions'; await settle();
  assert.equal(waiting.hidden, true, 'leaving the page puts the notice away');
  b.location.hash = '#/sessions/erring'; await settle();
  assert.equal(b.location.hash, '#/sessions/erring', 'a 5xx keeps the session page too');
  assert.equal(waiting.hidden, false);
  assert.equal(open(), true);

  // Try again asks once more, and the session opens when the answer finally comes.
  const asked = lookups();
  h.route({'GET /api/session': () => ({id: 'erring', title: 'Came back', agent: 'claude', state: 'running'})});
  await h.$('session-waiting-retry').onclick(); await settle();
  assert.equal(lookups(), asked + 1, 'Try again asks again');
  assert.equal(waiting.hidden, true, 'and the waiting notice goes');
  assert.equal(terminalState.selected?.id, 'erring', 'the session opens where it was waiting');
  assert.equal(h.$('session-heading').textContent, 'Came back');
  assert.equal(b.location.hash, '#/sessions/erring');
  b.location.hash = '#/sessions'; await settle();

  // Back to sessions on the waiting page leaves, without pretending anything about the session.
  h.route({'GET /api/session': () => { throw new Error('Load failed'); }});
  b.location.hash = '#/sessions/asleep'; await settle();
  assert.equal(waiting.hidden, false);
  h.$('session-waiting-back').onclick(); await settle();
  assert.equal(b.location.hash, '#/sessions');
  assert.equal(open(), false);
  assert.equal(waiting.hidden, true);
  h.route({
    'GET /api/session': ({query}) => (query.get('id') === 'old'
      ? {id: 'old', title: 'Last month', agent: 'claude', state: 'exited'} : fail(400, 'Session not found', 'SESSION_NOT_FOUND')),
  });

  // ---- Back closes the sheet, not the page under it. Android's Back button navigates, so a
  // sheet that did nothing would send a phone out of the work it was in the middle of.
  {
    const page = browser('#/sessions');
    const history = page.history;
    const {openSheet} = await load('dom.js');
    const h = createHost();
    const sheet = h.$('create-dialog');
    const before = history.backs;

    openSheet(sheet);
    assert.equal(sheet.open, true);
    assert.equal(history.backs, before, 'opening a sheet navigates nowhere');
    page.fire('popstate');
    assert.equal(sheet.open, false, 'Back puts the sheet away');
    await tick();
    assert.equal(history.backs, before, 'and does not then go back a second time');

    // Closed by Escape or its own button: the entry it added goes back with it, so the next
    // Back is the page's own, not a press that lands on a sheet already gone.
    openSheet(sheet);
    sheet.close();
    await tick();
    assert.equal(history.backs, before + 1, 'the entry is handed back');
    page.fire('popstate');
    assert.equal(sheet.open, false);

    // Cancel, then open the same sheet again straight away. A dialog fires its close event in
    // a later task, so that first close is handled when the second entry is already pushed.
    // Both entries must still come back, or a stray one is left for the page's own Back to
    // spend -- which is how ending a session stopped returning to the list.
    openSheet(sheet);
    sheet.close();
    openSheet(sheet);
    await tick();
    assert.equal(sheet.open, true, 'the sheet opened again is open');
    const twice = history.backs;
    sheet.close();
    await tick();
    assert.equal(history.backs, twice + 1, 'both entries are handed back in one step');
    assert.equal(location.hash, '#/sessions', 'and the page underneath is where it was');

    // A sheet that starts something keeps its hands off the page that follows. Launching a
    // session opens that session's own address on top of the sheet's entry; closing the sheet
    // afterwards must not spend an entry that now belongs to the session.
    openSheet(sheet);
    history.pushState(null, '', '/#/sessions/abc');
    const spent = history.backs;
    sheet.close();
    await tick();
    assert.equal(history.backs, spent, 'the sheet leaves alone an entry that is no longer its own');
    assert.equal(location.hash, '#/sessions/abc', 'so the session it just started stays open');

    // The entry a sheet leaves behind must never be spent by the NEXT sheet. Launching a
    // session from the New session sheet pushes the session's own entry on top of the sheet's,
    // so the sheet's entry is gone for good. Counting it as still owed made the following
    // sheet -- End session, the phone's session menu, any of them -- step back through the
    // session's entry as well. Measured in a browser before this was fixed: six runs in ten
    // ended on the sessions list instead of the session the reader was in.
    page.location.hash = '#/sessions';
    openSheet(sheet);
    history.pushState(null, '', '/#/sessions/xyz');  // the session the sheet started
    sheet.close();
    await tick();
    openSheet(sheet);
    await tick();
    const owed = history.backs;
    sheet.close();
    await tick();
    assert.equal(location.hash, '#/sessions/xyz', 'the next sheet closes without leaving the session');
    assert.ok(history.backs <= owed + 1, 'and goes back at most the one entry it pushed');

    // A sheet that opens a page gives its entry up before it closes. Handing one back is a
    // traversal the browser performs later, and a page pushed in between is what that traversal
    // lands on: in Chromium, push, push, go(-1), push ends on the FIRST address with the new
    // entry eaten -- the reader thrown out of the session they just started. Measured in the
    // full suite as a session running on the list with its page gone.
    {
      const {leaveSheetEntries} = await load('dom.js');
      // A browser does not traverse on the call: it queues the step and takes it later, which
      // is the whole bug, so the step is queued here too and taken after the page has pushed.
      const immediately = history.go.bind(history);
      let queued = null;
      history.go = by => { queued = by; };
      page.location.hash = '#/sessions';
      openSheet(sheet);
      leaveSheetEntries();                                 // what New session, Attach and
      sheet.close();                                       // Handoff do before they close...
      await tick();
      history.pushState(null, '', '/#/sessions/started');  // ...as the session it started opens
      if (queued !== null) immediately(queued);            // and the queued step lands now
      history.go = immediately;
      assert.equal(location.hash, '#/sessions/started', 'the session it started stays open');

      // The next sheet still accounts for itself: its own entry, handed back, page untouched.
      openSheet(sheet);
      const owed = history.backs;
      sheet.close();
      await tick();
      assert.equal(history.backs, owed + 1, 'the sheet after it hands back its own entry');
      assert.equal(location.hash, '#/sessions/started', 'and leaves the session alone');
    }

    // A sheet already open is not opened again, and adds no second entry to press Back through.
    openSheet(sheet);
    const entries = history.backs;
    openSheet(sheet);
    sheet.close();
    await tick();
    assert.equal(history.backs, entries + 1, 'one entry per sheet, however many times it is asked');
  }

  console.log('PASS: router parses only known routes, ignores secret fragments, replaces unknown routes, sets aria-current and moves focus on navigation; session links open, Back/Close never stop the agent; Back closes a sheet rather than the page under it');
})().catch(error => { console.error(error); process.exit(1); });
