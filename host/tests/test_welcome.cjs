// First-run welcome page and agent sign-in guidance, against a fake DOM and fake host.
// Fixtures only: no browser, network, tunnel or real agent. No sign-in status is probed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHost, fail, load, tick} = require('./fixtures/dom.cjs');

function setGlobal(name, value) {
  Object.defineProperty(globalThis, name, {value, configurable: true, writable: true});
}

// A tiny location/history pair, enough for redirects and hash navigation.
function browser(initial = '') {
  const location = {pathname: '/', search: '', hash: initial};
  const history = {
    replaceState(_, __, url) { location.hash = url.includes('#') ? url.slice(url.indexOf('#')) : ''; },
    pushState(_, __, url) { location.hash = url.slice(url.indexOf('#')); },
  };
  setGlobal('location', location);
  setGlobal('history', history);
  return location;
}

const AGENTS = [
  // The first state after startup says 'unverified' even for missing agents.
  {id: 'kiro', name: 'Kiro', installed: false, executable: 'kiro-cli', readiness: 'unverified'},
  {id: 'claude', name: 'Claude Code', installed: true, executable: 'claude', readiness: 'unverified'},
  {id: 'codex', name: 'Codex', installed: true, executable: 'codex', readiness: 'unverified'},
  {id: 'gemini', name: 'Gemini', installed: true, executable: 'gemini', readiness: 'unverified'},
  {id: 'opencode', name: 'OpenCode', installed: true, executable: 'opencode', readiness: 'provider_unverified'},
  {id: 'pi', name: 'Pi', installed: true, executable: 'pi', readiness: 'unverified'},
];
const WORKSPACE = '/Users/me/<b>code</b>';
const SESSION = {id: 's7', agent: 'claude', title: 'Claude Code sign-in', cwd: WORKSPACE, state: 'running', created: 1};
const state = (owner = true) => ({owner, device: owner ? 'This computer' : 'Phone', workspace: WORKSPACE, sessions: [], agents: AGENTS});

(async () => {
  const {store, readinessText} = await load('store.js');
  const guide = await load('agent-guide.js');
  const {bindWelcome, firstRun} = await load('views/welcome.js');
  const router = await load('router.js');

  // ---- One shared source: the commands match the host's own login commands (agents.py).
  assert.equal(guide.signInGuide('claude').command, 'claude auth login');
  assert.equal(guide.signInGuide('codex').command, 'codex login');
  assert.equal(guide.signInGuide('kiro').command, 'kiro-cli login');
  assert.equal(guide.signInGuide('opencode').command, 'opencode auth login');
  for (const id of ['claude', 'codex', 'kiro', 'opencode']) assert.equal(guide.signInGuide(id).kind, 'login', id);
  // Agents without a CLI login command open a normal session and sign in there.
  assert.deepEqual([guide.signInGuide('gemini').kind, guide.signInGuide('gemini').command], ['chat', undefined]);
  assert.match(guide.signInGuide('gemini').text, /\/auth/);
  assert.match(guide.signInGuide('pi').text, /\/login/);
  assert.match(guide.signInGuide('unknown-agent', 'Mystery').text, /Mystery/);
  assert.match(guide.CREDENTIALS_NOTE, /never reads, stores or sends/);
  const agentsSource = fs.readFileSync(path.join(__dirname, '../agents.py'), 'utf8');
  assert.match(agentsSource, /return \[executable, 'auth', 'login'\]/, 'opencode auth login');
  assert.match(agentsSource, /\['auth', 'login'\] if agent == 'claude' else \['login'\]/, 'claude auth login, codex/kiro-cli login');
  // ---- Install guidance: one source, official npm/Homebrew commands only. An agent whose only
  // official install is a piped script gets its official install page instead. Each entry names
  // the page it came from and the date it was checked.
  for (const id of ['claude', 'codex', 'gemini', 'opencode', 'kiro', 'pi']) {
    const entry = guide.INSTALL[id];
    assert(entry, 'install guidance for ' + id);
    assert.match(entry.source, /^https:\/\//, id + ' source');
    assert.match(entry.page, /^https:\/\//, id + ' official page');
    assert.match(entry.checked, /^\d{4}-\d{2}-\d{2}$/, id + ' checked date');
    for (const command of entry.commands) {
      assert.match(command, /^(npm install -g |brew install )/, id + ': ' + command);
      assert.doesNotMatch(command, /curl|wget|\||\birm\b|\biex\b|sudo/, id + ' prints no piped installer');
    }
  }
  assert.deepEqual(guide.INSTALL.kiro.commands, [], 'Kiro: official install page only');
  assert.ok(guide.INSTALL.codex.commands.includes('npm install -g @openai/codex'));
  assert.match(guide.installGuide('kiro', 'Kiro').text, /Kiro is not installed on this computer/);
  createHost();  // installNodes builds elements
  const kiroNodes = guide.installNodes(guide.installGuide('kiro', 'Kiro'));
  assert.ok(kiroNodes.every(node => typeof node === 'string' || node.tag !== 'a'), 'text only: the host links nowhere new');
  assert.match(kiroNodes.map(node => typeof node === 'string' ? node : node.textContent).join(''), /Official install page: https:\/\/kiro\.dev\//);
  const codexNodes = guide.installNodes(guide.installGuide('codex', 'Codex'));
  assert.deepEqual(codexNodes.filter(node => node.tag === 'code').map(node => node.textContent), guide.INSTALL.codex.commands, 'commands set as code');
  // Caveats with their official source: OpenCode v2's flags are not yet verified against the
  // Aterus adapter, and Google moved unpaid and Google One users to Antigravity CLI.
  for (const [id, pattern, source] of [
    ['opencode', /not yet verified/, 'https://opencode.ai/docs/cli/'],
    ['gemini', /Antigravity CLI/, 'https://geminicli.com/docs/get-started/installation/'],
  ]) {
    assert.match(guide.INSTALL[id].note, pattern, id + ' note');
    assert.equal(guide.INSTALL[id].noteSource, source, id + ' note source');
    const text = guide.installNodes(guide.installGuide(id, id)).map(node => typeof node === 'string' ? node : node.textContent).join('');
    assert.ok(text.includes(guide.INSTALL[id].note + ' Source: ' + source), id + ' note shown with its source, as text');
  }
  for (const [id, entry] of Object.entries(guide.INSTALL)) {
    assert.equal(typeof entry.note === 'string', typeof entry.noteSource === 'string', id + ': a note always names its source');
    if (entry.noteSource) assert.match(entry.noteSource, /^https:\/\//, id + ' note source is https');
  }

  // Decision (a): an unprobed agent reads "Sign-in unknown".
  assert.equal(readinessText({readiness: 'unverified'}), 'Sign-in unknown');
  assert.equal(readinessText({}), 'Sign-in unknown');
  assert.equal(readinessText({installed: false, readiness: 'unverified'}), 'Not installed', 'installed wins over a stale readiness');

  // ---- Owner: the welcome page shows the workspace, every agent and its sign-in guidance.
  {
    const location = browser('#/welcome');
    const h = createHost();
    store.state = state(true);
    h.route({
      'POST /api/onboarding': () => ({done: true}),
      'POST /api/sessions': () => SESSION,
      'GET /api/state': () => ({...state(true), sessions: [SESSION]}),
      'GET /api/output': () => ({data: '', offset: 0, state: 'running'}),
      'GET /api/folders': () => ({path: '', parent: null, truncated: false, folders: []}),
      'GET /api/agent-controls': () => ({login: true, variant: 'standard'}),
    });
    bindWelcome();
    router.render();
    await tick();
    assert.equal(h.$('welcome-page').hidden, false);
    assert.equal(h.$('welcome-workspace').textContent, WORKSPACE, 'the path is text, never markup');
    assert.match(h.$('welcome-credentials').textContent, /never reads, stores or sends/);
    const items = h.$('welcome-agents').children;
    assert.equal(items.length, AGENTS.length);
    const byName = Object.fromEntries(items.map(item => [item.children[0].textContent, item]));
    assert.match(byName['Claude Code'].text, /Sign-in unknown/);
    assert.match(byName['Claude Code'].text, /claude auth login/);
    assert.match(byName.Kiro.text, /Not installed/);
    assert.doesNotMatch(byName.Kiro.text, /Sign-in unknown/);
    const button = item => item.children.find(child => child.tag === 'button');
    assert.equal(button(byName.Kiro), undefined, 'nothing to sign in to when the agent is not installed');
    assert.match(byName.Kiro.text, /Official install page: https:\/\/kiro\.dev\//, 'how to install it instead');
    assert.doesNotMatch(byName['Claude Code'].text, /Official install page/, 'installed agents show sign-in only');
    assert.equal(button(byName['Claude Code']).attributes['aria-label'], 'Sign in to Claude Code');
    assert.equal(h.requests('GET /api/onboarding').length, 0);
    assert.equal(h.calls.filter(call => /status|whoami|probe/.test(call.url)).length, 0, 'no sign-in probes');

    // Sign in runs the agent's own login command in a terminal, in the workspace root.
    await button(byName['Claude Code']).onclick();
    assert.deepEqual(h.requests('POST /api/sessions').at(-1).body,
      {agent: 'claude', cwd: WORKSPACE, title: 'Claude Code sign-in', kind: 'login'});
    assert.equal(h.$('session-page').hidden, false, 'the sign-in terminal opens');
    assert.equal(h.requests('POST /api/onboarding').length, 0, 'signing in to one agent does not end the welcome');

    // Gemini has no CLI login command: Sign in opens a normal Gemini session.
    await button(byName.Gemini).onclick();
    assert.deepEqual(h.requests('POST /api/sessions').at(-1).body,
      {agent: 'gemini', cwd: WORKSPACE, title: 'Gemini sign-in', kind: 'chat'});

    // A refusal from the host (for example an older OpenCode) is shown on the page.
    h.route({'POST /api/sessions': () => fail(400, 'This OpenCode version has no CLI login command.', 'BAD_REQUEST')});
    await button(byName.OpenCode).onclick();
    assert.match(h.$('welcome-error').textContent, /no CLI login command/);
    assert.equal(button(byName.OpenCode).disabled, false);

    // Skip is always there: it saves "done" and goes to Sessions.
    location.hash = '#/welcome';
    await h.$('welcome-skip').onclick();
    assert.deepEqual(h.requests('POST /api/onboarding').at(-1).body, {done: true});
    assert.equal(location.hash, '#/sessions');
    assert.equal(h.$('sessions-page').hidden, false, 'Sessions shows at once');
    assert.equal(h.$('welcome-page').hidden, true);
    assert.equal(globalThis.document.activeElement, h.$('sessions-title'), 'focus lands on the Sessions heading');

    // Pair your phone: done, then Devices.
    location.hash = '#/welcome';
    await h.$('welcome-pair').onclick();
    assert.equal(location.hash, '#/devices');

    // Start your first session: done, then Sessions with the New session sheet open.
    location.hash = '#/welcome';
    await h.$('welcome-start').onclick();
    assert.equal(location.hash, '#/sessions');
    assert.equal(h.$('sessions-page').hidden, false);
    assert.equal(h.$('create-dialog').open, true);
    // The sheet was opened from New session, so closing it returns focus there, not to a hidden page.
    assert.equal(globalThis.document.activeElement, h.$('new-session'));
    assert.equal(h.requests('POST /api/onboarding').length, 3);

    // If saving fails, say so and stay.
    location.hash = '#/welcome';
    h.route({'POST /api/onboarding': () => fail(500, 'Could not save.', 'INTERNAL')});
    await h.$('welcome-skip').onclick();
    assert.equal(location.hash, '#/welcome');
    assert.match(h.$('welcome-next-error').textContent, /Could not save/, 'shown next to the actions, not in the agent list');
    assert.doesNotMatch(h.$('welcome-error').textContent, /Could not save/);

    // Agent status changes while the page is open: the list follows, without rebuilding
    // (and dropping focus) when nothing changed.
    router.render();
    const before = h.$('welcome-agents').children;
    store.state = {...state(true), agents: AGENTS.map(agent => agent.id === 'kiro' ? {...agent, installed: true} : agent)};
    for (const timer of h.timers) timer();
    const after = h.$('welcome-agents').children;
    assert.notEqual(after, before);
    assert(after[0].children.some(child => child.tag === 'button'), 'a newly installed agent gets Sign in');
    for (const timer of h.timers) timer();
    assert.equal(h.$('welcome-agents').children, after, 'no rebuild without a change');
  }

  // ---- Paired devices never see the welcome page: it redirects to Sessions.
  {
    const location = browser('#/welcome');
    const h = createHost();
    store.state = state(false);
    h.route({});
    bindWelcome();
    router.render();
    await tick();
    assert.equal(location.hash, '#/sessions');
    assert.equal(h.$('welcome-page').hidden, true);
    assert.equal(h.$('sessions-page').hidden, false);
    assert.deepEqual(h.$('welcome-agents').children, []);
    assert.equal(h.calls.length, 0, 'a device asks the host nothing about onboarding');
  }

  // ---- First run: the owner lands on Welcome until it is done; deep links are respected.
  for (const [owner, done, hash, expected, asks] of [
    [true, false, '', '#/welcome', 1],
    [true, false, '#/sessions', '#/welcome', 1],
    [true, true, '', '', 1],
    [true, false, '#/devices', '#/devices', 0],
    [true, false, '#/sessions/ab12', '#/sessions/ab12', 0],
    [false, false, '', '', 0],
  ]) {
    const location = browser(hash);
    const h = createHost();
    store.state = state(owner);
    h.route({'GET /api/onboarding': () => ({done})});
    await firstRun();
    assert.equal(location.hash, expected, JSON.stringify({owner, done, hash}));
    assert.equal(h.requests('GET /api/onboarding').length, asks);
  }
  {
    // If the flag cannot be read, Aterus still opens normally.
    const location = browser('');
    const h = createHost();
    store.state = state(true);
    h.route({'GET /api/onboarding': () => fail(500, 'Could not read.', 'INTERNAL')});
    await firstRun();
    assert.equal(location.hash, '');
  }

  // ---- Help: the owner can reopen the welcome; everyone reads the same sign-in guidance.
  for (const owner of [true, false]) {
    browser('#/help');
    const h = createHost();
    store.state = state(owner);
    bindWelcome();
    router.render();
    assert.equal(h.$('help-welcome').hidden, !owner, 'reopen link is for the owner only');
    const rows = h.$('help-agents').children;
    assert.equal(rows.length, AGENTS.length);
    assert.match(rows.map(row => row.text).join('\n'), /Claude Code[\s\S]*claude auth login/);
    const kiro = rows.find(row => row.children[0].textContent === 'Kiro: ');
    assert.match(kiro.text, /Official install page: https:\/\/kiro\.dev\//, 'Help shows how to install a missing agent');
    assert.match(h.$('help-credentials').textContent, /never reads, stores or sends/);
  }

  // ---- New session: the selected agent's sign-in guidance comes from the same source.
  {
    browser('#/sessions');
    const h = createHost();
    store.state = state(true);
    h.route({
      'GET /api/folders': () => ({path: '', parent: null, truncated: false, folders: []}),
      'GET /api/agent-controls': () => ({login: true, variant: 'standard'}),
    });
    const {bindCreate} = await load('views/create.js');
    bindCreate();
    h.$('agent-select').value = 'codex';
    await h.$('new-session').onclick();
    assert.match(h.$('agent-signin').text, /codex login/);
    h.$('agent-select').value = 'pi';
    h.$('agent-select').onchange();
    assert.match(h.$('agent-signin').text, /\/login/);
    assert.match(h.$('agent-signin').text, /never reads, stores or sends/);
    h.$('agent-select').value = 'kiro';
    h.$('agent-select').onchange();
    assert.doesNotMatch(h.$('agent-signin').text, /kiro-cli login/, 'no sign-in promise for an agent that is not installed');
    assert.match(h.$('agent-signin').text, /Official install page: https:\/\/kiro\.dev\//, 'install guidance instead');
  }

  console.log('PASS: welcome page (owner only, workspace, agents, sign-in, skip and next steps), first-run redirect, Help reopen, shared sign-in guidance in Welcome, Help and New session; no probes (fixtures only)');
})().catch(error => { console.error(error); process.exit(1); });
