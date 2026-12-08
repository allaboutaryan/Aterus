// Hash router and app shell navigation. Fixtures only.
const assert = require('node:assert/strict');
const {createHost, load, tick} = require('./fixtures/dom.cjs');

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
    set(value) { this._hash = value.startsWith('#') ? value : '#' + value; entries.push(this._hash); (listeners.hashchange || []).forEach(fn => fn()); },
  });
  const history = {
    replaced: [],
    replaceState(_, __, url) { const hash = url.includes('#') ? url.slice(url.indexOf('#')) : ''; location._hash = hash; this.replaced.push(url); },
    pushState(_, __, url) { location._hash = url.slice(url.indexOf('#')); entries.push(location._hash); },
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
  for (const page of ['devices', 'help', 'settings']) assert.equal(h.$(page + '-page').hidden, true);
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

  // A session route shows the sessions page and hands the id to its handler.
  b.location.hash = '#/sessions/s9';
  assert.equal(seen.at(-1), 'session:s9');
  assert.equal(h.$('sessions-page').hidden, false);
  assert.equal(links[0].attributes['aria-current'], 'page');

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
  const {bindTerminal, terminalState} = await load('views/terminal.js');
  store.state = {
    owner: true,
    agents: [{id: 'claude', name: 'Claude Code', installed: true}],
    sessions: [{id: 's1', title: 'Fix tests', agent: 'claude', state: 'running'}],
  };
  h.route({
    'GET /api/agent-controls': () => ({variant: 'standard', submit: '\r'}),
    'GET /api/output': () => ({data: '', offset: 0, state: 'running'}),
  });
  bindTerminal({refresh: async () => {}, loadFiles: async () => {}});
  const dialog = h.$('terminal-dialog');
  b.location.hash = '#/sessions/s1'; await tick(); await tick();
  assert.equal(dialog.open, true, 'a session link opens that session');
  assert.equal(terminalState.selected.id, 's1');
  b.location.hash = '#/sessions'; await tick();
  assert.equal(dialog.open, false, 'Back to #/sessions closes the view');
  b.location.hash = '#/sessions/s1'; await tick(); await tick();
  h.$('close-terminal').onclick();
  assert.equal(b.location.hash, '#/sessions', 'closing the view updates the address');
  assert.equal(h.requests('POST /api/stop').length, 0, 'closing never stops the agent');
  b.location.hash = '#/sessions/gone'; await tick();
  assert.equal(b.location.hash, '#/sessions', 'unknown sessions fall back to the list');
  assert.equal(dialog.open, false);

  console.log('PASS: router parses only known routes, ignores secret fragments, replaces unknown routes, sets aria-current and moves focus on navigation; session links open, Back/Close never stop the agent');
})().catch(error => { console.error(error); process.exit(1); });
