// + File: pick a file or folder in the session folder and put its reference in the message
// box. Fixtures only: no browser, network or real agent. Nothing is sent until Send.
const assert = require('node:assert/strict');
const {createHost, deferred, fail, load, tick} = require('./fixtures/dom.cjs');

function setGlobal(name, value) {
  Object.defineProperty(globalThis, name, {value, configurable: true, writable: true});
}

function storage() {
  const data = {};
  return {data, getItem: key => (key in data ? data[key] : null), setItem: (key, value) => { data[key] = String(value); },
    removeItem: key => { delete data[key]; }};
}

(async () => {
  setGlobal('localStorage', storage());
  // Debounce timers run only when the test says so.
  const pending = [];
  setGlobal('setTimeout', (fn, ms) => { pending.push({fn, ms}); return pending.length; });
  setGlobal('clearTimeout', id => { if (pending[id - 1]) pending[id - 1].fn = null; });
  const runTimers = async () => { for (const timer of pending.splice(0)) timer.fn?.(); await tick(); };

  const {formatReference, MENTION_AGENTS} = await load('agent-guide.js');
  const {refMention, setRefMention} = await load('preferences.js');

  // ---- Formatting: a plain relative path by default, always followed by a space.
  assert.equal(formatReference('codex', 'src/app.js', 'file', false), 'src/app.js ');
  assert.equal(formatReference('codex', 'src/my app.js', 'file', false), '"src/my app.js" ');
  assert.equal(formatReference('opencode', 'app/src', 'dir', false), 'app/src/ ', 'a folder ends with a slash');
  assert.equal(formatReference('pi', 'a b/c.md', 'file', true), '"a b/c.md" ', 'Pi stays plain until its @ is verified');
  // @ mentions only where verified, each in that agent's own form.
  assert.deepEqual(MENTION_AGENTS.map(agent => agent.id), ['claude', 'gemini', 'kiro']);
  assert.equal(formatReference('claude', 'src/app.js', 'file', true), '@src/app.js ');
  assert.equal(formatReference('claude', 'src/my app.js', 'file', true), '"src/my app.js" ', 'Claude quoting is unverified: plain path');
  assert.equal(formatReference('gemini', 'My Docs/f.txt', 'file', true), '@My\\ Docs/f.txt ');
  assert.equal(formatReference('kiro', 'src/app.js', 'file', true), '@./src/app.js ');
  assert.equal(formatReference('kiro', 'my docs/f.txt', 'file', true), '@"./my docs/f.txt" ');
  assert.equal(formatReference('codex', 'src/app.js', 'file', true), 'src/app.js ', 'no @ mode for other agents');
  // Characters an agent's own @ parser may treat specially: the mention falls back to a plain path.
  assert.equal(formatReference('gemini', 'src/(app)/page.tsx', 'file', true), 'src/(app)/page.tsx ');
  assert.equal(formatReference('gemini', '[id]/x.tsx', 'file', true), '[id]/x.tsx ');
  assert.equal(formatReference('gemini', 'a\tb.md', 'file', true), '"a\tb.md" ');
  assert.equal(formatReference('claude', 'a#b.md', 'file', true), 'a#b.md ');
  assert.equal(formatReference('kiro', 'say "hi".txt', 'file', true), "'say \"hi\".txt' ");
  // A double quote inside a name: single quotes instead, or the name as it is if it has both.
  assert.equal(formatReference('codex', 'say "hi".txt', 'file', false), "'say \"hi\".txt' ");
  assert.equal(formatReference('codex', 'it\'s "x".md', 'file', false), 'it\'s "x".md ');
  assert.equal(formatReference('gemini', 'src/app-1_b.v2.ts', 'file', true), '@src/app-1_b.v2.ts ', 'ordinary names keep the @ form');

  // A folder mention would make the agent read everything inside, even names + File hides.
  for (const id of ['claude', 'gemini', 'kiro']) assert.equal(formatReference(id, 'certs', 'dir', true), 'certs/ ', id + ' folders stay plain');

  // ---- The @ choice is per agent, on this device only, off by default.
  assert.equal(refMention('claude'), false);
  setRefMention('claude', true);
  assert.equal(refMention('claude'), true);
  assert.equal(refMention('gemini'), false);
  assert.deepEqual(Object.keys(localStorage.data), ['aterus.refMode.claude'], 'only a yes/no per agent, no paths');
  setRefMention('claude', false);
  assert.equal(refMention('claude'), false);

  const {terminalState} = await load('views/terminal.js');
  const {bindRefs} = await load('views/refs.js');

  const ROOT = {path: '', parent: null, truncated: false, next: null, entries: [
    {name: 'app', path: 'app', kind: 'dir'},
    {name: '<b>x</b>.md', path: '<b>x</b>.md', kind: 'file'},
    {name: 'readme.md', path: 'readme.md', kind: 'file'},
  ]};
  const APP = {path: 'app', parent: '', truncated: true, next: '200.' + 'a'.repeat(32), entries: [
    {name: 'my file.ts', path: 'app/my file.ts', kind: 'file'},
  ]};
  const APP_MORE = {path: 'app', parent: '', truncated: false, next: null, entries: [
    {name: 'zz.ts', path: 'app/zz.ts', kind: 'file'},
  ]};

  function session(agent = 'codex') {
    const h = createHost();
    h.route({
      'GET /api/refs': ({query}) => (query.get('cursor') ? APP_MORE : query.get('path') === 'app' ? APP : ROOT),
      'GET /api/refs/search': ({query}) => ({matches: [{path: 'app/index.ts', kind: 'file'}, {path: 'app', kind: 'dir'}],
        partial: query.get('q') === 'many'}),
    });
    terminalState.selected = {id: 's1', agent, state: 'running'};
    const field = h.$('terminal-input');
    field.tagName = 'TEXTAREA';
    bindRefs();
    return {h, field};
  }
  const listed = h => h.$('refs-list').children.map(item => item.children[0]);

  // ---- Open, browse, and insert a file at the cursor.
  {
    const {h, field} = session();
    field.value = 'look at  please';
    field.selectionStart = field.selectionEnd = 8;
    await h.$('ref-open').onclick();
    await tick();
    assert.equal(h.$('refs-dialog').open, true);
    assert.equal(h.requests('GET /api/refs')[0].url, '/api/refs?id=s1&path=');
    const buttons = listed(h);
    assert.deepEqual(buttons.map(b => b.attributes['aria-label']),
      ['Open folder app', 'Insert <b>x</b>.md', 'Insert readme.md'], 'names are plain text, folders say they open');
    assert.equal(buttons[1].children[1].textContent, '<b>x</b>.md');
    assert.equal(h.$('refs-up').hidden, true, 'no Up at the session folder');
    assert.equal(h.$('refs-path').textContent, 'Session folder');

    await buttons[0].onclick();
    await tick();
    assert.equal(h.requests('GET /api/refs')[1].url, '/api/refs?id=s1&path=app');
    assert.equal(h.$('refs-path').textContent, 'app');
    assert.equal(h.$('refs-up').hidden, false);
    assert.equal(h.$('refs-more').hidden, false, 'a long folder offers more');
    assert.match(h.$('refs-status').textContent, /first part/i, 'a cut-off listing says so');
    await h.$('refs-more').onclick();
    await tick();
    assert.match(h.requests('GET /api/refs').at(-1).url, /cursor=200\.a{32}/);
    assert.deepEqual(listed(h).map(b => b.attributes['aria-label']), ['Insert app/my file.ts', 'Insert app/zz.ts']);
    assert.equal(h.$('refs-more').hidden, true);

    await listed(h)[0].onclick();
    assert.equal(field.value, 'look at "app/my file.ts" please', 'inserted at the cursor, quoted for spaces');
    assert.equal(field.selectionStart, 'look at "app/my file.ts" '.length, 'the cursor follows the reference');
    assert.equal(h.$('refs-dialog').open, false);
    assert.equal(globalThis.document.activeElement, field);
    assert.equal(h.requests('POST').length, 0, 'nothing is sent until Send');
  }

  // ---- Up one level, Insert this folder, and the @ form for an agent that has it on.
  {
    setRefMention('kiro', true);
    const {h, field} = session('kiro');
    field.value = 'see';
    field.selectionStart = field.selectionEnd = 3;
    await h.$('ref-open').onclick();
    await tick();
    assert.match(h.$('refs-mode').textContent, /@ mentions are on for Kiro/);
    await listed(h)[0].onclick();
    await tick();
    await h.$('refs-up').onclick();
    await tick();
    assert.equal(h.$('refs-path').textContent, 'Session folder');
    await listed(h)[0].onclick();
    await tick();
    h.$('refs-insert-folder').onclick();
    assert.equal(field.value, 'see app/ ', 'a folder is a plain path even with @ on, with a space before and after');
    setRefMention('kiro', false);
  }

  // ---- Search: two characters, debounced; folders open, files insert; partial says so.
  {
    const {h, field} = session();
    await h.$('ref-open').onclick();
    await tick();
    const search = h.$('refs-search');
    search.value = 'i';
    search.oninput();
    await runTimers();
    assert.equal(h.requests('GET /api/refs/search').length, 0, 'one character does not search');
    search.value = 'in';
    search.oninput();
    search.value = 'ind';
    search.oninput();
    await runTimers();
    assert.equal(h.requests('GET /api/refs/search').length, 1, 'typing quickly sends one search');
    assert.equal(h.requests('GET /api/refs/search')[0].url, '/api/refs/search?id=s1&q=ind');
    assert.deepEqual(listed(h).map(b => b.attributes['aria-label']), ['Insert app/index.ts', 'Open folder app']);
    assert.match(h.$('refs-status').textContent, /2 matches/);
    search.value = 'many';
    search.oninput();
    await runTimers();
    assert.match(h.$('refs-status').textContent, /more may exist/i);
    // Clearing the search goes back to the folder.
    search.value = '';
    search.oninput();
    await runTimers();
    assert.equal(h.$('refs-path').textContent, 'Session folder');
    assert.equal(listed(h).length, 3);
    search.value = 'ind';
    search.oninput();
    await runTimers();
    await listed(h)[0].onclick();
    assert.equal(field.value, 'app/index.ts ');
  }

  // ---- A slow answer for an old folder never replaces a newer one.
  {
    const {h} = session();
    const slow = deferred();
    h.route({'GET /api/refs': ({query}) => (query.get('path') === 'app' ? slow.promise : ROOT)});
    await h.$('ref-open').onclick();
    await tick();
    const opening = listed(h)[0].onclick();
    await tick();
    h.route({'GET /api/refs': () => ROOT});
    const search = h.$('refs-search');
    search.value = 'ind';
    search.oninput();
    await runTimers();
    slow.resolve(APP);
    await opening;
    await tick();
    assert.deepEqual(listed(h).map(b => b.attributes['aria-label']), ['Insert app/index.ts', 'Open folder app'], 'the stale folder is dropped');
  }

  // ---- Errors are shown in the sheet; Close returns focus to + File.
  {
    const {h} = session();
    h.route({'GET /api/refs': () => fail(400, 'That folder no longer exists on this computer.', 'WORKSPACE_MISSING')});
    await h.$('ref-open').onclick();
    await tick();
    assert.equal(h.$('refs-error').textContent, 'That folder no longer exists on this computer.');
    assert.equal(h.$('refs-list').children.length, 0);
    h.$('refs-close').onclick();
    assert.equal(h.$('refs-dialog').open, false);
    await tick();
    assert.equal(globalThis.document.activeElement, h.$('ref-open'));
  }

  // ---- Opening a folder moves focus to its name and says what is there.
  {
    const {h} = session();
    await h.$('ref-open').onclick();
    await tick();
    assert.equal(h.$('refs-status').textContent, '', 'the first listing is not announced over the heading');
    await listed(h)[0].onclick();
    await tick();
    assert.equal(globalThis.document.activeElement, h.$('refs-path'), 'focus is not lost with the tapped button');
    await h.$('refs-up').onclick();
    await tick();
    assert.equal(h.$('refs-status').textContent, 'Session folder: 3 items.');
    assert.equal(globalThis.document.activeElement, h.$('refs-path'));
  }

  // ---- A failed Show more keeps what is listed.
  {
    const {h} = session();
    await h.$('ref-open').onclick();
    await tick();
    await listed(h)[0].onclick();
    await tick();
    h.route({'GET /api/refs': () => fail(400, 'That page is no longer available. Open the folder again.', 'INVALID_CURSOR')});
    await h.$('refs-more').onclick();
    await tick();
    assert.equal(listed(h).length, 1, 'the first page stays');
    assert.equal(h.$('refs-error').textContent, 'That page is no longer available. Open the folder again.');
  }

  // ---- While search results show, folder actions step aside; one character goes back to the folder.
  {
    const {h} = session();
    await h.$('ref-open').onclick();
    await tick();
    await listed(h)[0].onclick();
    await tick();
    const search = h.$('refs-search');
    search.value = 'ind';
    search.oninput();
    await runTimers();
    assert.equal(h.$('refs-up').hidden, true);
    assert.equal(h.$('refs-insert-folder').hidden, true, 'Insert this folder cannot insert a folder no longer shown');
    search.value = 'i';
    search.oninput();
    await runTimers();
    assert.equal(h.$('refs-path').textContent, 'app');
    assert.equal(h.$('refs-insert-folder').hidden, false);
    search.value = 'ind';
    search.oninput();
    await runTimers();
    await listed(h)[1].onclick();
    await tick();
    assert.equal(search.value, '', 'opening a folder from the results clears the search');
  }

  // ---- Escape (the dialog closes without Close) drops a pending search; reopening starts clean.
  {
    const {h} = session();
    await h.$('ref-open').onclick();
    await tick();
    h.$('refs-search').value = 'ind';
    h.$('refs-search').oninput();
    h.$('refs-dialog').close();
    await tick();
    await runTimers();
    assert.equal(h.requests('GET /api/refs/search').length, 0, 'no search after the sheet closed');
    await h.$('ref-open').onclick();
    await tick();
    assert.equal(listed(h).length, 3);
  }

  // ---- Leaving or ending the session closes the sheet with the others.
  {
    const {h} = session();
    await h.$('ref-open').onclick();
    await tick();
    const {closeSheets} = await load('views/session-tools.js');
    closeSheets();
    assert.equal(h.$('refs-dialog').open, false);
  }

  // ---- No session open, no picker.
  {
    const {h} = session();
    terminalState.selected = null;
    await h.$('ref-open').onclick();
    assert.equal(h.$('refs-dialog').open, false);
    assert.equal(h.requests('GET /api/refs').length, 0);
  }

  console.log('PASS: + File references: per-agent formatting with a trailing space, @ mentions opt-in per verified agent, browse, paging, debounced search, insert at the cursor, stale answers dropped, errors (fixtures only)');
})().catch(error => { console.error(error); process.exit(1); });
