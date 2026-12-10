// Sessions at a glance: compact rows grouped Needs you / Running / Finished, the "Needs you"
// signals (title, app badge, nav dot, one announcement per episode), search, older pages,
// the Archived sheet, rename and archive. Fixtures only: no browser, network or real agent.
const assert = require('node:assert/strict');
const {createHost, fail, load, tick} = require('./fixtures/dom.cjs');

function setGlobal(name, value) {
  Object.defineProperty(globalThis, name, {value, configurable: true, writable: true});
}

const NOW = 1767225600 * 1000;
const AGENTS = [
  {id: 'claude', name: 'Claude Code', installed: true, version: '2.1.0', readiness: 'unverified'},
  {id: 'codex', name: 'Codex', installed: true, version: '0.9.0', readiness: 'unverified'},
];
const session = (id, extra = {}) => ({id, agent: 'claude', title: 'Session ' + id, cwd: '/w/app', model: '',
  state: 'exited', created: NOW / 1000 - 3600, kind: 'chat', archived: 0, ...extra});
const state = (sessions, extra = {}) => ({owner: true, device: 'This computer', workspace: '/w', instance: 'i1',
  agents: AGENTS, sessions, more_sessions: false, archived_count: 0, ...extra});

let badges = [];
function setup(initial) {
  const h = createHost();
  let current = initial;
  h.setState = next => { current = next; };
  h.route({
    'GET /api/state': () => current,
    'GET /api/agent-controls': () => ({login: true, variant: 'standard', submit: '\r'}),
    'GET /api/output': ({query}) => ({data: '', offset: Number(query.get('offset')), state: 'exited'}),
  });
  badges = [];
  setGlobal('navigator', {onLine: true, setAppBadge: async count => { badges.push(count); }, clearAppBadge: async () => { badges.push(0); }});
  setGlobal('addEventListener', () => {});
  setGlobal('EventSource', undefined);
  const location = {pathname: '/', search: '', hash: '#/sessions'};
  setGlobal('location', location);
  setGlobal('history', {
    replaceState(_, __, url) { location.hash = url.includes('#') ? url.slice(url.indexOf('#')) : ''; },
    pushState(_, __, url) { location.hash = url.slice(url.indexOf('#')); },
    back() { location.hash = '#/sessions'; },
  });
  globalThis.document.title = 'Sessions · Aterus';
  return h;
}

const groups = h => h.$('sessions').children.map(group => group.id);
const rowsOf = (h, id) => h.$('sessions').children.find(group => group.id === 'group-' + id)?.children
  .filter(child => child.classList.contains('session-row')) || [];
const ids = (h, id) => rowsOf(h, id).map(row => row.id.replace('card-', ''));

(async () => {
  const realNow = Date.now;
  Date.now = () => NOW;
  const {refresh, forgetDrawn} = await load('views/workspace.js');
  const {relativeTime, bindSessionList, resetSessionList} = await load('views/session-list.js');
  const {pageTitle} = await load('attention.js');
  const {store} = await load('store.js');
  const reset = () => { forgetDrawn(); resetSessionList(); };

  // ---- Relative time: short words, then a date.
  {
    const now = NOW / 1000;
    assert.equal(relativeTime(now - 20, NOW), 'just now');
    assert.equal(relativeTime(now - 5 * 60, NOW), '5 min ago');
    assert.equal(relativeTime(now - 3 * 3600 - 10, NOW), '3 h ago');
    assert.equal(relativeTime(now - 30 * 3600, NOW), 'yesterday');
    assert.match(relativeTime(now - 9 * 86400, NOW), /\w+ \d+|\d+ \w+/, 'older ones show the date');
    assert.equal(relativeTime(now + 50, NOW), 'just now', 'a computer clock ahead is not "in the future"');
  }

  // ---- Groups: Needs you first, then Running, then Finished (collapsed after five).
  {
    const finished = Array.from({length: 7}, (_, i) => session('f' + i, {created: NOW / 1000 - 7200 - i}));
    const h = setup(state([
      session('a', {agent: 'codex', title: 'Approve deploy', state: 'running', attention: true, created: NOW / 1000 - 300}),
      session('b', {state: 'running', attention: false, created: NOW / 1000 - 600}),
      ...finished,
    ]));
    reset();
    bindSessionList({refresh});
    await refresh();
    assert.deepEqual(groups(h), ['group-attention', 'group-running', 'group-finished']);
    const attention = h.$('sessions').children[0];
    assert.match(attention.children[0].text, /Needs you/);
    const [row] = rowsOf(h, 'attention');
    assert.equal(row.id, 'card-a');
    assert.equal(row.tag, 'button');
    assert.ok(row.classList.contains('needs-you'));
    assert.equal(row.children[0].textContent, 'Approve deploy');
    assert.equal(row.children[1].textContent, 'Codex · app · started 5 min ago');
    assert.match(row.children[2].text, /Needs you/, 'the chip says it in words');
    assert.deepEqual(ids(h, 'running'), ['b']);
    assert.deepEqual(ids(h, 'finished'), ['f0', 'f1', 'f2', 'f3', 'f4'], 'finished collapses after five');
    const more = h.$('sessions').children[2].children.find(child => child.id === 'finished-more');
    assert.equal(more.textContent, 'Show all 7 finished');
    // Focus on Show all survives a redraw (here, a minute passing).
    globalThis.document.activeElement = more;
    Date.now = () => NOW + 61_000;
    await refresh();
    const redrawn = h.$('sessions').children[2].children.find(child => child.id === 'finished-more');
    assert.notEqual(redrawn, more);
    assert.equal(globalThis.document.activeElement, redrawn, 'focus follows the rebuilt button');
    Date.now = () => NOW;
    await refresh();
    h.$('sessions').children[2].children.find(child => child.id === 'finished-more').onclick();
    assert.deepEqual(ids(h, 'finished'), finished.map(s => s.id));
    assert.equal(globalThis.document.activeElement.id, 'card-f5', 'focus moves to the first row it revealed');
    assert.equal(h.$('session-count').textContent, '9');
    // The 4-second refresh keeps the list expanded and redraws nothing unchanged.
    const before = h.$('sessions').children;
    await refresh();
    assert.equal(h.$('sessions').children, before);

    // ---- Needs you signals: title, app badge, nav dot, and one polite announcement.
    assert.equal(globalThis.document.title, '(1) Sessions · Aterus');
    assert.deepEqual(badges, [1]);
    assert.equal(h.$('sessions-dot').hidden, false);
    assert.match(h.$('sessions-dot').text, /1 session needs you/);
    assert.equal(h.$('attention-announce').textContent, 'Approve deploy needs you.');
    h.$('attention-announce').textContent = '';
    h.setState(state([session('a', {agent: 'codex', title: 'Approve deploy', state: 'running', attention: true}),
      session('b', {state: 'running', attention: true, title: 'Second'})]));
    await refresh();
    assert.equal(h.$('attention-announce').textContent, 'Second needs you.', 'only the new episode is announced');
    assert.equal(globalThis.document.title, '(2) Sessions · Aterus');
    pageTitle('Help · Aterus');
    assert.equal(globalThis.document.title, '(2) Help · Aterus', 'every page keeps the count');
    pageTitle('Sessions · Aterus');
    // The question is answered: every signal clears, and a later question is announced again.
    h.setState(state([session('a', {agent: 'codex', title: 'Approve deploy', state: 'running', attention: false})]));
    await refresh();
    assert.equal(globalThis.document.title, 'Sessions · Aterus');
    assert.equal(badges.at(-1), 0, 'the badge is cleared');
    assert.equal(h.$('sessions-dot').hidden, true);
    assert.deepEqual(groups(h), ['group-running']);
    h.setState(state([session('a', {agent: 'codex', title: 'Approve deploy', state: 'running', attention: true})]));
    await refresh();
    assert.equal(h.$('attention-announce').textContent, 'Approve deploy needs you.');
    // Answered, then asked again: the same words change slightly so they are read again.
    h.setState(state([session('a', {agent: 'codex', title: 'Approve deploy', state: 'running', attention: false})]));
    await refresh();
    h.setState(state([session('a', {agent: 'codex', title: 'Approve deploy', state: 'running', attention: true})]));
    await refresh();
    assert.equal(h.$('attention-announce').textContent, 'Approve deploy needs you.\u00a0');
  }

  // ---- No app badge support is fine; nothing breaks.
  {
    const h = setup(state([session('a', {state: 'running', attention: true})]));
    setGlobal('navigator', {onLine: true});
    reset();
    await refresh();
    assert.equal(h.$('sessions-dot').hidden, false);
  }

  // ---- Search appears above ten sessions and filters titles on this device only.
  {
    const many = Array.from({length: 11}, (_, i) => session('s' + i, {title: i === 7 ? 'Deploy the site' : 'Task ' + i, created: NOW / 1000 - i}));
    const h = setup(state(many.slice(0, 10)));
    reset();
    bindSessionList({refresh});
    await refresh();
    assert.equal(h.$('session-search-box').hidden, true, 'ten or fewer: no search box');
    h.setState(state(many));
    await refresh();
    assert.equal(h.$('session-search-box').hidden, false);
    const calls = h.calls.length;
    h.$('session-search').value = 'DEPLOY';
    h.$('session-search').dispatch('input');
    assert.deepEqual(ids(h, 'finished'), ['s7']);
    assert.equal(h.calls.length, calls, 'search sends nothing to the computer');
    h.$('session-search').value = 'task';
    h.$('session-search').dispatch('input');
    assert.equal(ids(h, 'finished').length, 10, 'no collapse while searching');
    h.$('session-search').value = 'zzz';
    h.$('session-search').dispatch('input');
    assert.deepEqual(groups(h), ['sessions-no-match']);
    assert.equal(h.$('sessions').children[0].textContent, 'No sessions match “zzz”.');
    assert.equal(h.$('empty').classList.contains('hidden'), true, 'not the first-run empty state');
    h.$('session-search').value = '';
    h.$('session-search').dispatch('input');
  }

  // ---- Older sessions come a page at a time, after the newest twenty.
  {
    const h = setup(state([session('n1', {created: 2000}), session('n2', {created: 1000})], {more_sessions: true}));
    reset();
    bindSessionList({refresh});
    await refresh();
    assert.equal(h.$('sessions-older').hidden, false);
    h.route({'GET /api/sessions': ({query}) => (query.get('before') === '1000' && query.get('before_id') === 'n2'
      ? {sessions: [session('o1', {created: 900}), session('o2', {created: 800})], more: false} : fail(400, 'bad', 'INVALID_CURSOR'))});
    await h.$('sessions-older').onclick();
    await tick();
    assert.equal(h.requests('GET /api/sessions')[0].url, '/api/sessions?before=1000&before_id=n2');
    assert.deepEqual(ids(h, 'finished'), ['n1', 'n2', 'o1', 'o2']);
    assert.equal(h.$('sessions-older').hidden, true, 'no more pages');
    assert.equal(globalThis.document.activeElement.id, 'card-o1', 'focus moves to the first older row');
    await refresh();
    assert.deepEqual(ids(h, 'finished'), ['n1', 'n2', 'o1', 'o2'], 'loaded pages stay through refreshes');
    // A loaded older session renamed or archived here changes in the list too.
    const {updateListed} = await load('views/session-list.js');
    updateListed('o1', {title: 'Renamed old'});
    updateListed('o2', null);
    h.setState(state([session('n1', {created: 2000}), session('n2', {created: 1000, title: 'n2 again'})], {more_sessions: true}));
    await refresh();
    assert.deepEqual(ids(h, 'finished'), ['n1', 'n2', 'o1']);
    assert.equal(rowsOf(h, 'finished')[2].children[0].textContent, 'Renamed old');
    // A newer session pushes n2 out of the state's window: loaded pages start over, so n2 is
    // never stranded between them, and Load older shows again.
    h.setState(state([session('n0', {created: 3000}), session('n1', {created: 2000})], {more_sessions: true}));
    await refresh();
    assert.deepEqual(ids(h, 'finished'), ['n0', 'n1']);
    assert.equal(h.$('sessions-older').hidden, false);
  }

  // ---- Archived sheet: restore for everyone, delete for the owner only, after a confirm.
  for (const owner of [false, true]) {
    const h = setup(state([session('n1')], {archived_count: 2, owner}));
    reset();
    bindSessionList({refresh});
    await refresh();
    assert.equal(h.$('sessions-archived').hidden, false);
    assert.equal(h.$('sessions-archived').textContent, 'Archived (2)');
    let archived = [session('x1', {title: 'Old one', archived: 1}), session('x2', {title: 'Older one', archived: 1})];
    h.route({
      'GET /api/sessions': ({query}) => (query.get('archived') === '1' ? {sessions: archived, more: false} : fail(400, 'no', 'NO')),
      'POST /api/sessions/archive': ({body}) => { archived = archived.filter(s => s.id !== body.id); return {ok: true}; },
      'POST /api/sessions/delete': ({body}) => { archived = archived.filter(s => s.id !== body.id); return {ok: true}; },
    });
    await h.$('sessions-archived').onclick();
    await tick();
    assert.equal(h.$('archived-dialog').open, true);
    const items = h.$('archived-list').children;
    assert.equal(items.length, 2);
    const buttons = items[0].children.at(-1).children;
    assert.equal(buttons[0].text.replace(/\s+/g, ' '), 'Restore Old one', 'the name says which session');
    assert.equal(buttons.length, owner ? 2 : 1, owner ? 'the owner can delete' : 'phones cannot delete');
    const states = h.requests('GET /api/state').length;
    await buttons[0].onclick();
    await tick();
    assert.deepEqual(h.requests('POST /api/sessions/archive').at(-1).body, {id: 'x1', archived: false});
    assert.equal(h.$('archived-list').children.length, 1);
    assert.ok(h.requests('GET /api/state').length > states, 'the main list refreshes');
    if (owner) {
      const remove = h.$('archived-list').children[0].children.at(-1).children[1];
      assert.equal(remove.text.replace(/\s+/g, ' '), 'Delete Older one');
      await remove.onclick();
      assert.equal(h.$('delete-dialog').open, true);
      assert.match(h.$('delete-text').textContent, /“Older one”/);
      assert.match(h.$('delete-text').textContent, /Project files are not touched/);
      assert.equal(h.requests('POST /api/sessions/delete').length, 0, 'nothing is deleted before the confirm');
      await h.$('delete-confirm').onclick();
      await tick();
      assert.deepEqual(h.requests('POST /api/sessions/delete')[0].body, {id: 'x2'});
      assert.equal(h.$('delete-dialog').open, false);
      assert.equal(h.$('archived-list').children.length, 0);
      assert.equal(h.$('archived-empty').hidden, false);
    }
  }

  // ---- Rename from the session menu, and Archive from the ended card.
  {
    const {openTerminal, pollOutput, bindTerminal, terminalState: view} = await load('views/terminal.js');
    const fix = session('s1', {title: 'Fix the build', state: 'running'});
    const h = setup(state([fix]));
    store.state = state([fix]);
    h.route({'GET /api/output': () => ({data: '', offset: 0, state: 'running'})});
    bindTerminal({refresh, loadFiles: async () => {}});
    await openTerminal(fix);
    await pollOutput();
    h.$('menu-rename').onclick();
    assert.equal(h.$('session-rename-dialog').open, true);
    assert.equal(h.$('session-rename-input').value, 'Fix the build');
    h.$('session-rename-input').value = '   ';
    await h.$('session-rename-form').onsubmit({preventDefault() {}});
    assert.equal(h.requests('POST /api/sessions/rename').length, 0);
    assert.equal(h.$('session-rename-error').textContent, 'Use a name of 1 to 120 characters.');
    h.route({'POST /api/sessions/rename': () => ({ok: true})});
    h.$('session-rename-input').value = '  Fix the login  ';
    await h.$('session-rename-form').onsubmit({preventDefault() {}});
    assert.deepEqual(h.requests('POST /api/sessions/rename')[0].body, {id: 's1', title: 'Fix the login'});
    assert.equal(h.$('session-rename-dialog').open, false);
    assert.equal(h.$('session-heading').textContent, 'Fix the login');
    assert.equal(view.selected.title, 'Fix the login');
    // A refused name keeps the sheet open with the computer's reason.
    h.$('menu-rename').onclick();
    h.route({'POST /api/sessions/rename': () => fail(400, 'Use a name of 1 to 120 characters on one line.', 'INVALID_TITLE')});
    h.$('session-rename-input').value = 'ok';
    await h.$('session-rename-form').onsubmit({preventDefault() {}});
    assert.equal(h.$('session-rename-dialog').open, true);
    assert.equal(h.$('session-rename-error').textContent, 'Use a name of 1 to 120 characters on one line.');
    h.$('session-rename-dialog').close();

    // Running: no Archive. Ended: Archive goes back to the list.
    assert.equal(h.$('ended-archive').hidden, true);
    h.route({'GET /api/output': () => ({data: '', offset: 0, state: 'exited'}), 'POST /api/sessions/archive': () => ({ok: true})});
    await pollOutput();
    assert.equal(h.$('ended-archive').hidden, false);
    await h.$('ended-archive').onclick();
    await tick();
    assert.deepEqual(h.requests('POST /api/sessions/archive')[0].body, {id: 's1'});
    assert.equal(view.selected, null, 'the session page closes');
    assert.match(h.$('toast').textContent, /Archived “Fix the login”/);
  }

  Date.now = realNow;
  console.log('sessions view tests passed');
})().catch(error => {
  console.error(error);
  process.exit(1);
});
