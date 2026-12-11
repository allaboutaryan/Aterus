// View tests for New session, Files and Attach, against a fake DOM and fake host.
// Fixtures only: no browser, network, tunnel or real agent.
const assert = require('node:assert/strict');
const {createHost, deferred, fail, load, tick} = require('./fixtures/dom.cjs');

const SESSION = {id: 's9', agent: 'claude', title: 'Fix the build', cwd: '/w', state: 'running', created: 1767225600};
const state = (sessions = []) => ({
  owner: true, device: 'This computer', workspace: '/w', sessions,
  agents: [
    {id: 'kiro', name: 'Kiro', installed: false, executable: 'kiro-cli', readiness: 'not_installed'},
    {id: 'claude', name: 'Claude Code', installed: true, version: '2.1.0', readiness: 'unverified'},
    {id: 'opencode', name: 'OpenCode', installed: true, version: '0.0.55', readiness: 'unverified'},
  ],
});

// The routes every view needs: state, agent controls and terminal output.
function host(sessions) {
  const h = createHost();
  h.route({
    'GET /api/state': () => state(sessions),
    'GET /api/agent-controls': ({query}) => query.get('agent') === 'opencode'
      ? {login: false, variant: 'legacy-go', submit: '\x13'} : {login: true, variant: 'standard'},
    'GET /api/output': () => ({data: '', offset: 0, state: 'running'}),
    'GET /api/folders': ({query}) => FOLDERS[query.get('path') || ''],
  });
  return h;
}

const FOLDERS = {
  '': {path: '', parent: null, truncated: false,
    folders: [{name: 'app', path: 'app'}, {name: '<b>odd</b>', path: '<b>odd</b>'}]},
  app: {path: 'app', parent: '', truncated: false, folders: [{name: 'src', path: 'app/src'}]},
};
const folderButtons = h => h.$('folder-list').children.map(item => item.children[0]);
// Installed agents are cards of their own; the rest sit inside one folded row.
const cards = h => h.$('agent-cards').children
  .flatMap(node => node.classList?.contains('agent-more') ? node.children[1].children : [node])
  .map(card => {
  const [radio, name, meta, readiness] = card.children;
  return {radio, name: name.textContent, meta: meta.textContent, icon: readiness.children[0], text: readiness.children[1].textContent};
});

const submit = form => form.onsubmit({preventDefault() {}});
// Session rows inside their groups (Needs you, Running, Finished).
const sessionRows = h => h.$('sessions').children.flatMap(group => (group.children || []).filter(child => child.classList?.contains('session-row')));

(async () => {
  const {refresh} = await load('views/workspace.js');
  const {bindCreate, COPY_NOTICE} = await load('views/create.js');
  const {bindFiles, loadFiles} = await load('views/files.js');
  const {bindAttach} = await load('views/attach.js');
  const {terminalState} = await load('views/terminal.js');

  async function openCreate(h) {
    bindCreate();
    await refresh();
    h.$('new-session').onclick();
    await tick();
  }

  // ---- New session ----
  {
    const h = host();
    await openCreate(h);
    // Readiness cards: one radio per agent, words plus a decorative icon; missing agents disabled.
    const agentCards = cards(h);
    assert.deepEqual(agentCards.map(c => [c.radio.value, c.radio.disabled, c.radio.checked]),
      [['claude', false, true], ['opencode', false, false], ['kiro', true, false]],
      'agents you can start come first, and the first of them is preselected');
    // The agents that cannot start fold into one row, so Start is not two screens away.
    const folded = h.$('agent-cards').children.at(-1);
    assert.equal(folded.tag, 'details', 'agents that are not installed are folded away');
    assert.equal(folded.children[0].textContent, '1 more you can install');
    assert.equal(folded.children[1].children.length, 1, 'the folded row holds the agent');
    assert.equal(h.$('agent-cards').children.length, 3, 'two installed cards and one folded row');
    assert(agentCards.every(c => c.radio.type === 'radio' && c.radio.name === 'agent'));
    assert.deepEqual(agentCards.map(c => c.text), ['Sign-in unknown', 'Sign-in unknown', 'Not installed']);
    assert(agentCards.every(c => c.icon.attributes['aria-hidden'] === 'true' && c.icon.textContent));
    assert.equal(agentCards[0].meta, '2.1.0');
    assert.equal(h.$('agent-select').value, 'claude');
    assert.equal(h.$('create-dialog').open, true);
    assert.equal(h.$('cwd').value, '/w', 'the workspace root is the default folder');

    // Folder picker: browse into a folder, then back up; the choice fills the folder path.
    assert.deepEqual(folderButtons(h).map(b => b.textContent), ['app', '<b>odd</b>'], 'folder names are plain text');
    assert.equal(h.$('folder-up').hidden, true, 'no Up one level at the workspace root');
    assert.equal(h.$('folder-current').textContent, 'Workspace root');
    // One compact line at the top says where the session will run, without scrolling.
    assert.equal(h.$('create-place-text').textContent, 'Workspace root');
    assert.equal(folderButtons(h)[0].attributes['aria-label'], 'Open folder app');
    // The readiness line is a live region: changing folder must not rewrite (re-announce) it.
    const health = h.$('agent-health');
    let healthWrites = 0, healthText = health.textContent;
    Object.defineProperty(health, 'textContent', {configurable: true,
      get: () => healthText, set: value => { healthWrites++; healthText = value; }});
    await folderButtons(h)[0].onclick();
    await tick();
    assert.equal(healthWrites, 0, 'the agent readiness line is not re-announced on a folder change');
    delete health.textContent;
    health.textContent = healthText;
    assert.equal(h.requests('GET /api/folders').at(-1).url, '/api/folders?path=app');
    assert.equal(h.$('cwd').value, '/w/app');
    assert.equal(h.$('folder-current').textContent, 'app');
    assert.equal(h.$('create-place-text').textContent, 'app', 'the compact line follows the folder');
    assert.equal(globalThis.document.activeElement, h.$('folder-selected'), 'focus lands on the new location');
    assert.equal(h.$('folder-up').hidden, false, 'Up one level appears inside a folder');
    assert.deepEqual(folderButtons(h).map(b => b.textContent), ['src']);
    await h.$('folder-up').onclick();
    assert.equal(h.$('cwd').value, '/w');
    await folderButtons(h)[0].onclick();

    // Choosing another agent card updates the selection.
    agentCards[1].radio.checked = true;
    agentCards[1].radio.onchange();
    assert.equal(h.$('agent-select').value, 'opencode');
    agentCards[0].radio.checked = true;
    agentCards[0].radio.onchange();
    await tick();
    assert.match(h.$('agent-health').textContent, /2\.1\.0 · Sign-in unknown/);
    assert.equal(h.$('login-agent').disabled, false, 'sign-in is offered when the agent supports it');

    // Native session discovery fills the picker, and choosing one fills the resume field.
    // Labels are a name the user gave, else the time; a title from anywhere else is never shown.
    h.route({'GET /api/native-sessions': () => ({sessions: [
      {id: 'n1', name: 'Release prep', updated: 1700000000, active: true},
      {id: 'n2', title: 'Model-written title', updated: 1700000000},
      {id: 'n3'},
    ]})});
    assert.equal(h.$('resume-copy').disabled, false, 'Claude Code can continue a copy');
    await h.$('discover-sessions').onclick();
    const discovery = h.requests('GET /api/native-sessions')[0];
    assert.match(discovery.url, /agent=claude&cwd=%2Fw%2Fapp$/);
    const labels = h.$('native-session').children.map(o => [o.value, o.textContent]);
    assert.deepEqual(labels.map(l => l[0]), ['', 'n1', 'n2', 'n3']);
    assert.equal(labels[1][1], 'Release prep · open on the computer');
    assert.match(labels[2][1], /^Session from .*2023/);
    assert.doesNotMatch(labels[2][1], /Model-written/);
    assert.equal(labels[3][1], 'n3');
    assert.match(h.$('native-status').textContent, /^3 earlier sessions found/);
    h.$('native-session').value = 'n1';
    h.$('native-session').onchange();
    assert.equal(h.$('resume').value, 'n1');

    // Model discovery, supported and unsupported.
    h.route({'GET /api/models': () => ({supported: true, items: ['m1', {id: 'm2', name: 'Model two'}]})});
    await h.$('discover-models').onclick();
    assert.deepEqual(h.$('available-models').children.map(o => [o.textContent, o.value]), [['m1', 'm1'], ['Model two', 'm2']]);
    assert.equal(h.$('model-status').textContent, '2 models discovered');
    h.route({'GET /api/models': () => ({supported: false, items: []})});
    await h.$('discover-models').onclick();
    assert.match(h.$('model-status').textContent, /Automatic discovery is unavailable/);

    // Launch sends exactly the chosen fields, closes the sheet and opens the terminal.
    const created = deferred();
    h.route({'POST /api/sessions': () => created.promise, 'GET /api/state': () => state([SESSION])});
    h.$('session-title').value = 'Fix the build';
    h.$('model').value = 'm1';
    const launching = submit(h.$('create-form'));
    await tick();
    assert.equal(h.$('launch-button').disabled, true, 'launch is disabled while the request is in flight');
    created.resolve(SESSION);
    await launching;
    assert.deepEqual(h.requests('POST /api/sessions')[0].body,
      {agent: 'claude', cwd: '/w/app', title: 'Fix the build', model: 'm1', resume: 'n1', kind: 'chat', mode: 'continue'});
    assert.equal(h.$('create-dialog').open, false);
    assert.equal(h.$('session-page').hidden, false, 'the session page opens');
    assert.equal(h.$('session-heading').textContent, 'Fix the build');
    assert.equal(h.$('launch-button').disabled, false);
  }

  {
    // A host error stays in the sheet, in its alert region; the sheet stays open.
    const h = host();
    await openCreate(h);
    h.route({'POST /api/sessions': () => fail(400, 'That file or folder was not found.', 'FILE_NOT_FOUND')});
    await submit(h.$('create-form'));
    assert.equal(h.$('create-error').textContent, 'That file or folder was not found.');
    assert.equal(h.$('create-dialog').open, true);
    assert.equal(h.$('launch-button').disabled, false);

    // Sign in launches a login session for the same agent.
    h.route({'POST /api/sessions': () => SESSION});
    await h.$('login-agent').onclick();
    assert.equal(h.requests('POST /api/sessions').at(-1).body.kind, 'login');
  }

  {
    // A typed path moves the picker there; a path outside the chosen project empties it.
    const h = host();
    await openCreate(h);
    h.$('cwd').value = '/w/app/';
    await h.$('cwd').onchange();
    assert.equal(h.requests('GET /api/folders').at(-1).url, '/api/folders?path=app');
    assert.deepEqual(folderButtons(h).map(b => b.textContent), ['src']);
    assert.equal(h.$('folder-current').textContent, 'app');
    h.$('cwd').value = '/elsewhere/project';
    await h.$('cwd').onchange();
    assert.deepEqual(folderButtons(h), [], 'no stale list for a path the picker cannot show');
    assert.equal(h.$('folder-current').textContent, '/elsewhere/project');
    assert.match(h.$('folder-status').textContent, /only folders inside the chosen project/);
    assert.equal(h.$('folder-up').hidden, true);
    h.$('cwd').value = '/w';
    await h.$('cwd').onchange();
    assert.deepEqual(folderButtons(h).map(b => b.textContent), ['app', '<b>odd</b>'], 'the root lists again');
    assert.equal(h.$('folder-status').textContent, '');
  }

  {
    // Session cards show the folder relative to the workspace; counts use the right plural.
    const h = host([{...SESSION, cwd: '/w/app/src'}, {...SESSION, id: 's8', cwd: '/w', state: 'stopped'}]);
    await refresh();
    assert.deepEqual(sessionRows(h).map(row => row.children[1].textContent.split(' · ')[1]), ['app/src', 'Workspace root']);
    assert.equal(h.$('active-count').textContent, '1');
    assert.equal(h.$('active-label').textContent, 'live session');
    assert.equal(h.$('agent-label').textContent, 'agents installed', 'two installed agents');
    h.route({'GET /api/state': () => ({...state([]), agents: state().agents.slice(0, 2)})});
    await refresh();
    assert.equal(h.$('active-label').textContent, 'live sessions', 'zero takes the plural');
    assert.equal(h.$('agent-label').textContent, 'agent installed');
  }

  {
    // Where folders cannot be browsed (Windows), the sheet falls back to typing a path.
    const h = host();
    h.route({'GET /api/folders': () => fail(400, 'Windows project files are disabled until reparse-point-safe access is verified', 'BAD_REQUEST')});
    await openCreate(h);
    assert.equal(h.$('folder-picker').hidden, true, 'the picker steps aside');
    assert.equal(h.$('advanced').open, true, 'the typed path field is shown');
    assert.match(h.$('folder-status').textContent, /Type the folder path/);
    assert.equal(h.$('cwd').value, '/w');
  }

  {
    // One folder that cannot be opened (removed, or a link) is reported in place; browsing stays.
    const h = host();
    await openCreate(h);
    h.route({'GET /api/folders': ({query}) => query.get('path')
      ? fail(403, 'Links are not followed.', 'FILE_FORBIDDEN') : FOLDERS['']});
    await folderButtons(h)[0].onclick();
    assert.equal(h.$('folder-picker').hidden, false, 'the picker stays');
    assert.equal(h.$('advanced').open, false);
    assert.equal(h.$('folder-status').textContent, 'Links are not followed.');
    assert.equal(h.$('cwd').value, '/w', 'the choice is unchanged');
    assert.equal(h.$('folder-current').textContent, 'Workspace root');
  }

  {
    // Legacy OpenCode cannot take a model or resume ID; the fields are cleared and disabled.
    const h = host();
    await openCreate(h);
    h.$('model').value = 'stale';
    h.$('agent-select').value = 'opencode';
    h.$('agent-select').onchange();
    await tick();
    assert.equal(h.$('model').disabled, true);
    assert.equal(h.$('resume').disabled, true);
    assert.equal(h.$('model').value, '');
    assert.equal(h.$('login-agent').disabled, true);
  }

  {
    // A discovery answer for a different agent or folder is ignored.
    const h = host();
    await openCreate(h);
    const late = deferred();
    h.route({'GET /api/native-sessions': () => late.promise});
    const discovering = h.$('discover-sessions').onclick();
    await tick();
    h.$('agent-select').value = 'opencode';
    late.resolve({sessions: [{id: 'other', title: 'Wrong agent'}]});
    await discovering;
    assert.deepEqual(h.$('native-session').children.map(o => o.value), [''], 'stale discovery results are dropped');
    assert.equal(h.$('discover-sessions').disabled, false);
  }

  {
    // Continuing an earlier session: a chosen copy is asked for; a copy the host chose is said.
    const h = host();
    await openCreate(h);
    h.$('agent-select').value = 'claude';
    h.$('agent-select').onchange();
    h.route({'GET /api/native-sessions': () => ({sessions: []})});
    await h.$('discover-sessions').onclick();
    assert.equal(h.$('native-status').textContent, 'No earlier sessions of this agent in this folder.');
    h.route({'GET /api/native-sessions': () => ({sessions: [{id: 'n1', updated: 1700000000}]})});
    await h.$('discover-sessions').onclick();
    assert.match(h.$('native-status').textContent, /^1 earlier session found/);
    h.$('native-session').value = 'n1';
    h.$('native-session').onchange();
    h.$('resume-copy').checked = true;
    h.route({'POST /api/sessions': () => ({...SESSION, resume_mode: 'fork'})});
    await submit(h.$('create-form'));
    assert.equal(h.requests('POST /api/sessions')[0].body.mode, 'fork');
    assert.notEqual(h.$('toast').textContent, COPY_NOTICE, 'no notice when the user asked for the copy');

    await openCreate(h);
    h.route({'GET /api/native-sessions': () => ({sessions: [{id: 'n1', updated: 1700000000}]})});
    await h.$('discover-sessions').onclick();
    h.$('native-session').value = 'n1';
    h.$('native-session').onchange();
    assert.equal(h.$('resume-copy').checked, false);
    await submit(h.$('create-form'));
    assert.equal(h.requests('POST /api/sessions')[1].body.mode, 'continue');
    assert.equal(h.$('toast').textContent, COPY_NOTICE, 'the host continued a copy: say so');

    // No mode without an earlier session; agents without copies cannot ask for one.
    await openCreate(h);
    h.$('resume-copy').checked = true;
    await submit(h.$('create-form'));
    assert.equal('mode' in h.requests('POST /api/sessions')[2].body, false);
    h.$('agent-select').value = 'opencode';
    h.$('agent-select').onchange();
    assert.equal(h.$('resume-copy').disabled, true);
    assert.equal(h.$('resume-copy').checked, false);
  }

  {
    // The 4-second refresh never rebuilds unchanged content, and keeps focus on a card it rebuilds.
    const h = host([SESSION]);
    bindCreate();
    await refresh();
    const card = sessionRows(h)[0];
    assert.equal(card.id, 'card-s9');
    assert.equal(card.children[0].textContent, 'Fix the build');
    assert.match(card.children[1].textContent, /^Claude Code · Workspace root · started /, 'the root is named, not shown as an absolute path');
    // WCAG 2.5.3: the name is the visible text, so voice control can say what it sees.
    assert.equal(card.attributes['aria-label'], undefined, 'no aria-label that hides the visible text');
    assert.equal(card.children[2].children[0].attributes['aria-hidden'], 'true', 'the status icon is decorative');
    assert.equal(card.children[2].children[1].textContent, 'Running', 'the status is said in words');
    const agentCards = h.$('agent-cards').children;
    await refresh();
    assert.equal(sessionRows(h)[0], card, 'an unchanged refresh keeps the same nodes');
    assert.equal(h.$('agent-cards').children, agentCards);
    globalThis.document.activeElement = card;
    h.route({'GET /api/state': () => state([{...SESSION, title: 'Renamed'}])});
    await refresh();
    const rebuilt = sessionRows(h)[0];
    assert.notEqual(rebuilt, card);
    assert.equal(globalThis.document.activeElement, rebuilt, 'focus follows the rebuilt card');
    // Readiness cards are left alone while the New session sheet is open.
    h.$('create-dialog').open = true;
    const during = h.$('agent-cards').children;
    h.route({'GET /api/state': () => state([{...SESSION, title: 'Again'}])});
    await refresh();
    assert.equal(h.$('agent-cards').children, during, 'no rebuild under the user while choosing');
    // A change seen while the sheet was open is drawn on the next refresh after it closes.
    const installed = state([{...SESSION, title: 'Again'}]);
    installed.agents[0] = {...installed.agents[0], installed: true, version: '1.0.0', readiness: 'unverified'};
    h.route({'GET /api/state': () => installed});
    await refresh();
    h.$('create-dialog').open = false;
    await refresh();
    const kiro = h.$('agent-cards').children[0];
    assert.notEqual(h.$('agent-cards').children, during, 'the picker catches up once the sheet closes');
    assert.equal(kiro.children[0].disabled, false, 'an agent installed meanwhile becomes selectable');
  }

  // ---- Sidebar agents: installed ones, then a single link to the rest in Help ----
  {
    const h = host();
    await refresh();
    const items = h.$('agent-list').children;
    assert.deepEqual(items.filter(item => item.classList.contains('agent-item')).map(item => item.children[1].children[0].textContent),
      ['Claude Code', 'OpenCode'], 'only installed agents are listed');
    const more = items.at(-1);
    assert.equal(more.tag, 'a');
    assert.equal(more.attributes.href, '#/help');
    assert.equal(more.textContent, '1 more agent you can install →');
    assert.equal(cards(h).length, 3, 'New session still shows every agent');
  }

  // ---- OpenCode above major version 1: a neutral "Untested version" chip, not an error ----
  {
    const h = createHost();
    const newer = state();
    newer.agents[2] = {...newer.agents[2], version: '2.0.1'};
    newer.agents[1] = {...newer.agents[1], version: '3.0.0'};
    h.route({'GET /api/state': () => newer, 'GET /api/agent-controls': () => ({login: true, variant: 'standard'})});
    await refresh();
    const [claude, opencode] = h.$('agent-list').children;
    assert.doesNotMatch(claude.text, /Untested/, 'only OpenCode has a tested-version range');
    assert.match(opencode.text, /Untested version/);
    const chip = opencode.children[1].children.find(child => child.classList?.contains('chip'));
    assert.ok(chip, 'the note is a chip');
    assert.ok(chip.classList.contains('neutral'));
    const card = h.$('agent-cards').children[1];
    assert.match(card.text, /Untested version/);
    assert.doesNotMatch(h.$('agent-cards').children[0].text, /Untested/);
  }

  // ---- Files ----
  {
    const h = host();
    bindFiles();
    terminalState.selected = {id: 's1'};
    const hostile = '<img src=x onerror=alert(1)>.txt';
    h.route({'GET /api/files': () => [
      {path: hostile, size: 10, modified: 2},
      {path: 'dir/a b&c#d.txt', size: 2048, modified: 1},
    ]});
    await loadFiles();
    assert.equal(h.$('show-files').attributes['aria-pressed'], 'true', 'the selected view is announced');
    assert.equal(h.$('show-output').attributes['aria-pressed'], 'false');
    const rows = h.$('file-list').children;
    assert.equal(rows.length, 2);
    assert.equal(rows[0].children[0].textContent, hostile + ' · 1 KB', 'file names are rendered as text');
    const download = rows[1].children[2];
    assert.equal(download.href, '/api/file?id=s1&path=dir%2Fa%20b%26c%23d.txt', 'paths are URL-encoded');
    assert.equal(download.download, 'a b&c#d.txt');
    // A2: each link is named for its file, so a screen reader does not hear "Download, Download".
    const name = node => node.text.replace(/\s+/g, ' ').trim();
    assert.equal(name(download), 'Download dir/a b&c#d.txt');
    assert.equal(name(rows[1].children[1]), 'Insert path dir/a b&c#d.txt into message');

    // Preview shows text and marks truncation.
    h.route({'GET /api/preview': () => ({text: 'hello', truncated: true})});
    await rows[0].children[0].onclick();
    assert.equal(h.requests('GET /api/preview')[0].url, '/api/preview?id=s1&path=' + encodeURIComponent(hostile));
    assert.equal(h.$('file-preview').textContent, 'hello\n[Preview truncated]');
    assert.equal(h.$('file-preview-panel').hidden, false);
    // F1/A3: a header names the file, and the preview is labelled for screen readers.
    assert.equal(h.$('file-preview-name').textContent, hostile + ' · 1 KB');
    assert.equal(h.$('file-preview').attributes['aria-label'], 'Preview of ' + hostile);
    h.$('file-preview-close').onclick();
    assert.equal(h.$('file-preview-panel').hidden, true);
    assert.equal(h.$('file-preview').textContent, '', 'a closed preview keeps no file text');
    assert.equal(globalThis.document.activeElement, rows[0].children[0], 'focus returns to the file');

    // A preview that arrives after switching sessions is not shown.
    const late = deferred();
    h.route({'GET /api/preview': () => late.promise});
    h.$('file-preview').textContent = '';
    const previewing = rows[1].children[0].onclick();
    await tick();
    terminalState.selected = {id: 's2'};
    late.resolve({text: 'from the old session', truncated: false});
    await previewing;
    assert.equal(h.$('file-preview').textContent, '');

    // A preview error appears in the terminal alert region.
    terminalState.selected = {id: 's1'};
    h.route({'GET /api/preview': () => fail(400, 'Only regular files are supported.', 'NOT_A_FILE')});
    await rows[0].children[0].onclick();
    assert.equal(h.$('terminal-error').textContent, 'Only regular files are supported.');

    // Insert path: the relative path goes into the message box, on this device only.
    h.$('terminal-input').value = 'Look at';
    const sent = h.calls.length;
    rows[1].children[1].onclick();
    assert.equal(h.$('terminal-input').value, 'Look at dir/a b&c#d.txt ');
    assert.equal(h.calls.length, sent, 'nothing is sent until the user sends the message');
    assert.equal(h.$('show-output').attributes['aria-pressed'], 'true', 'back to the terminal');
    assert.equal(globalThis.document.activeElement, h.$('terminal-input'));
    h.$('terminal-input').value = '';
    rows[0].children[1].onclick();
    assert.equal(h.$('terminal-input').value, hostile + ' ');

    h.route({'GET /api/files': () => []});
    await loadFiles();
    assert.equal(h.$('file-list').textContent, 'No visible project files.');
  }

  {
    // Uploads: the size limit is checked before anything is sent.
    const h = host();
    bindFiles();
    terminalState.selected = {id: 's1'};
    const input = h.$('upload-file');
    input.files = [{name: 'big.bin', size: 4 * 1024 * 1024 + 1}];
    await input.onchange();
    assert.equal(h.$('upload-status').textContent, 'Upload limit is 4 MiB');
    assert.equal(h.requests('POST /api/upload').length, 0);

    h.route({'POST /api/upload': () => ({path: 'uploads/a.txt', size: 3}), 'GET /api/files': () => []});
    input.files = [{name: 'a.txt', size: 3, arrayBuffer: async () => new TextEncoder().encode('hi!').buffer}];
    input.value = 'C:\\fakepath\\a.txt';
    await input.onchange();
    assert.deepEqual(h.requests('POST /api/upload')[0].body, {id: 's1', name: 'a.txt', data: 'aGkh'});
    assert.equal(h.$('upload-status').textContent, 'Uploaded uploads/a.txt');
    assert.equal(h.requests('GET /api/files').length, 1, 'the list reloads after an upload');
    assert.equal(input.disabled, false);
    assert.equal(input.value, '', 'the chosen file is cleared');

    h.route({'POST /api/upload': () => fail(400, 'A file with that name already exists.', 'FILE_EXISTS')});
    await input.onchange();
    assert.equal(h.$('upload-status').textContent, 'A file with that name already exists.');
    assert.equal(input.disabled, false);
  }

  // ---- Attach existing ----
  {
    const h = host();
    bindAttach();
    await refresh();
    h.$('attach-password').value = 'left over';
    h.$('attach-existing').onclick();
    assert.equal(h.$('attach-dialog').open, true);
    assert.equal(h.$('attach-password').value, '', 'no password survives from a previous attempt');
    assert.equal(h.$('attach-submit').disabled, true);

    h.route({'GET /api/external/candidates': () => ({origins: ['http://127.0.0.1:4096']})});
    await h.$('attach-scan').onclick();
    assert.deepEqual(h.$('attach-origins').children.map(o => o.value), ['http://127.0.0.1:4096']);
    assert.equal(h.$('attach-origin').value, 'http://127.0.0.1:4096');

    // Live OpenCode: discovery sends the credentials once, then forgets the password.
    h.$('attach-kind').value = 'opencode-live';
    h.$('attach-username').value = 'opencode';
    h.$('attach-password').value = 'pw';
    h.route({'POST /api/external/discover': () => ({source: 'src1', sessions: [{id: 'n1', title: 'Chat', cwd: '/w'}]})});
    await h.$('attach-discover').onclick();
    assert.deepEqual(h.requests('POST /api/external/discover')[0].body, {origin: 'http://127.0.0.1:4096', password: 'pw', username: 'opencode'});
    assert.equal(h.$('attach-password').value, '');
    assert.deepEqual(h.$('attach-session').children.map(o => [o.textContent, o.value]), [['Chat · /w', 'n1']]);
    assert.equal(h.$('attach-submit').disabled, false);

    const attached = {...SESSION, id: 'a1', agent: 'opencode', attachment_kind: 'opencode-live'};
    h.route({'POST /api/external/attach': () => attached, 'GET /api/state': () => state([attached])});
    h.$('attach-session').value = 'n1';
    await submit(h.$('attach-form'));
    assert.deepEqual(h.requests('POST /api/external/attach')[0].body, {source: 'src1', native: 'n1'});
    assert.equal(h.$('attach-dialog').open, false);
    assert.equal(h.$('session-page').hidden, false, 'the session page opens');
    assert.equal(h.$('stop-session').textContent, 'Detach', 'attached sessions detach instead of ending');
  }

  {
    // Read-only Terminal view: no server fields, no credentials, a view request.
    const h = host();
    bindAttach();
    await refresh();
    h.$('attach-existing').onclick();
    h.$('attach-kind').value = 'terminal-view';
    h.$('attach-kind').onchange();
    assert.equal(h.$('attach-server-fields').classList.contains('hidden'), true);
    assert.match(h.$('attach-explanation').textContent, /cannot send keys/);
    h.route({'GET /api/external/terminals': () => ({items: [{id: 'r1', agent: 'claude', cwd: '/w'}]})});
    await h.$('attach-discover').onclick();
    assert.equal(h.requests('POST /api/external/discover').length, 0);
    const viewed = {...SESSION, id: 'v1', state: 'viewing', attachment_kind: 'terminal-view'};
    h.route({'POST /api/external/view': () => viewed, 'GET /api/state': () => state([viewed])});
    h.$('attach-session').value = 'r1';
    await submit(h.$('attach-form'));
    assert.deepEqual(h.requests('POST /api/external/view')[0].body, {reference: 'r1'});

    // Errors land in the status region, and closing the sheet forgets the password.
    h.$('attach-existing').onclick();
    h.$('attach-kind').value = 'opencode-live';
    h.$('attach-kind').onchange();
    h.route({'POST /api/external/discover': () => fail(403, 'This action is limited to the computer owner.', 'OWNER_ONLY')});
    await h.$('attach-discover').onclick();
    assert.equal(h.$('attach-status').textContent, 'This action is limited to the computer owner.');
    assert.equal(h.$('attach-discover').disabled, false);
    h.$('attach-password').value = 'typed';
    h.$('attach-close').onclick();
    assert.equal(h.$('attach-password').value, '');
    assert.equal(h.$('attach-dialog').open, false);
  }

  console.log('PASS: New session, Files and Attach views (readiness, discovery, launch, errors, safe rendering, uploads, attach flows; fixtures only)');
})().catch(error => { console.error(error); process.exit(1); });
