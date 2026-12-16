// First-run guided setup and agent sign-in guidance, against a fake DOM and fake host.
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
  const {bindDevices} = await load('views/devices.js');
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
  assert.match(kiroNodes.map(node => typeof node === 'string' ? node : node.textContent).join(''), /Official install page: https:\/\/kiro\.dev\//);
  // The install page is a link worth following, and it is the only link here. An href is only
  // ever an address from the INSTALL table: nothing a customer or an agent chooses reaches one,
  // and the new tab cannot reach back through window.opener or learn where Aterus is served.
  const pages = new Set(Object.values(guide.INSTALL).map(entry => entry.page).filter(Boolean));
  for (const id of Object.keys(guide.INSTALL)) {
    const links = guide.installNodes(guide.installGuide(id, id)).filter(node => node.tag === 'a');
    assert.equal(links.length, 1, id + ': exactly one link, the official install page');
    assert.equal(links[0].attributes.href, guide.INSTALL[id].page, id + ': the href is that agent\'s own page');
    assert.ok(pages.has(links[0].attributes.href), id + ': the href comes from the INSTALL table');
    assert.match(links[0].attributes.href, /^https:\/\//, id + ': HTTPS only');
    assert.equal(links[0].attributes.rel, 'noopener noreferrer', id + ': the new tab is cut off from this one');
    assert.equal(links[0].attributes.target, '_blank', id + ': Aterus stays where it was');
    assert.equal(links[0].textContent, guide.INSTALL[id].page, id + ': the link shows where it goes');
  }
  // Sign-in guidance names no address at all, so it can carry no link.
  for (const id of Object.keys(guide.INSTALL)) {
    assert.equal(guide.guideNodes(guide.signInGuide(id, id)).filter(node => node.tag === 'a').length, 0,
      id + ': sign-in guidance links nowhere');
  }
  const codexNodes = guide.installNodes(guide.installGuide('codex', 'Codex'));
  const commands = codexNodes.filter(node => node.tag === 'span');
  assert.deepEqual(commands.map(node => node.children[0].textContent), guide.INSTALL.codex.commands, 'commands set as code');
  // Every command carries a Copy button, so none of it has to be retyped by hand.
  assert.deepEqual(commands.map(node => node.children[1].textContent), ['Copy', 'Copy']);
  assert.deepEqual(commands.map(node => node.children[1].attributes['aria-label']),
    guide.INSTALL.codex.commands.map(command => 'Copy the command ' + command),
    'the button names the command it copies');
  let copied = '';
  setGlobal('navigator', {clipboard: {writeText: async text => { copied = text; }}});
  await commands[0].children[1].onclick();
  assert.equal(copied, guide.INSTALL.codex.commands[0], 'Copy puts exactly that command on the clipboard');
  assert.equal(commands[0].children[1].textContent, 'Copied', 'the button says it worked');
  assert.equal(commands[0].children[2].textContent, 'Copied ' + copied, 'and a screen reader is told the same');
  assert.equal(commands[0].children[2].attributes.role, 'status');
  // No clipboard (an older browser, or a page the browser does not trust with one): say how to
  // copy by hand rather than failing quietly or claiming success.
  setGlobal('navigator', {});
  await commands[1].children[1].onclick();
  assert.equal(commands[1].children[1].textContent, 'Copy', 'the button never claims a copy that did not happen');
  assert.match(commands[1].children[2].textContent, /Select the command and copy it/);
  // Caveats with their official source: OpenCode v2's flags are not yet verified against the
  // Aterus adapter, and Google stopped serving Gemini CLI to its consumer plans.
  for (const [id, pattern, source] of [
    ['opencode', /not yet verified/, 'https://opencode.ai/docs/cli/'],
    // The note is Google's announcement, so it cites the announcement and not the install page.
    ['gemini', /Antigravity CLI/, 'https://developers.googleblog.com/an-important-update-transitioning-gemini-cli-to-antigravity-cli'],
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

  // ---- Owner: guided setup. One task per step, each step its own address.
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
    const step = () => h.$('welcome-wizard').dataset.step;
    const shown = () => ['intro', 'folder', 'agent', 'phone', 'done'].filter(name => !h.$('welcome-' + name).hidden);

    // Step 1: one task on screen, counted, with nothing else competing for the eye.
    assert.equal(h.$('welcome-page').hidden, false);
    assert.equal(step(), 'intro');
    assert.deepEqual(shown(), ['intro'], 'exactly one step is on screen');
    assert.equal(h.$('welcome-count').textContent, 'Step 1 of 5');
    assert.equal(h.$('welcome-next').textContent, 'Get started');
    assert.equal(h.$('welcome-back').hidden, true, 'nothing to go back to on the first step');
    for (const id of ['welcome-start', 'welcome-skip-step']) {
      assert.equal(h.$(id).hidden, true, id + ' belongs to a later step');
    }
    assert.equal(h.$('welcome-skip').hidden, false, 'a way out is offered from the first step');

    // Forward: each step has its own address, so a reload and the browser's Back both work.
    const walk = ['folder', 'agent', 'phone'];
    for (const [index, name] of walk.entries()) {
      await h.$('welcome-next').onclick();
      assert.equal(location.hash, '#/welcome/' + name, 'step ' + name + ' has its own address');
      assert.equal(step(), name);
      assert.deepEqual(shown(), [name]);
      assert.equal(h.$('welcome-count').textContent, 'Step ' + (index + 2) + ' of 5');
      assert.equal(h.$('welcome-back').hidden, false, name + ' can go back');
      assert.equal(globalThis.document.activeElement, h.$('welcome-title'), 'focus moves to the step heading');
      assert.ok(h.$('welcome-title').textContent.length > 0, name + ' names its task');
      assert.equal(h.$('welcome-skip').hidden, false, name + ' still offers a way out');
    }

    // Pairing happens on this step rather than somewhere else: the one pairing panel moves
    // into it, and skipping is the only other way on. Reaching the step starts no tunnel.
    assert.equal(h.$('welcome-next').hidden, true);
    assert.equal(h.$('phone-setup').parentElement, h.$('welcome-phone-host'), 'the pairing panel is in the step');
    assert.equal(h.$('phone-setup').hidden, false, 'and the owner can see it');
    // The step's heading and words already say this; the panel does not repeat them on screen,
    // and its heading stays for a screen reader, which reads a section by its name.
    assert.equal(h.$('phone-setup-title').classList.contains('visually-hidden'), true);
    assert.equal(h.$('phone-intro').hidden, true, 'the panel drops its intro inside the step');
    assert.equal(h.$('welcome-skip-step').textContent, 'Skip for now');
    assert.deepEqual(h.requests('POST /api/connect/start'), [], 'reaching the step starts no tunnel by itself');

    // Back walks the steps in order.
    await h.$('welcome-back').onclick();
    assert.equal(location.hash, '#/welcome/agent');
    assert.equal(step(), 'agent');
    assert.equal(h.$('phone-setup').parentElement, h.$('devices-phone-home'),
      'leaving the step hands the one panel back to Devices, where it belongs the rest of the time');
    assert.equal(h.$('phone-setup-title').classList.contains('visually-hidden'), false,
      'and on its own page the panel gets its heading back');
    assert.equal(h.$('phone-intro').hidden, false);
    await h.$('welcome-back').onclick();
    assert.equal(location.hash, '#/welcome/folder');
    await h.$('welcome-back').onclick();
    assert.equal(location.hash, '#/welcome', 'the first step is the plain address');
    assert.equal(step(), 'intro');
    await h.$('welcome-back').onclick();
    assert.equal(step(), 'intro', 'Back on the first step stays put');

    // The folder step names folders and never shows a path: paths live on Workspaces.
    location.hash = '#/welcome/folder';
    router.render();
    const rows = h.$('welcome-projects').children;
    assert.equal(rows.length, 1, 'a host from before workspaces still lists the folder it started with');
    assert.doesNotMatch(rows[0].text, /\/Users\/me/, 'the step shows the folder name, not its path');
    assert.match(rows[0].text, /started here/);
    assert.equal(h.$('welcome-choose').hidden, false, 'this computer can open its own folder dialog');

    // The agent step keeps the sign-in guidance, unchanged.
    location.hash = '#/welcome/agent';
    router.render();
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
    assert.match(byName.Kiro.text, /Official install page:\s+https:\/\/kiro\.dev\//, 'how to install it instead');
    assert.doesNotMatch(byName['Claude Code'].text, /Official install page/, 'installed agents show sign-in only');
    assert.equal(button(byName['Claude Code']).attributes['aria-label'], 'Sign in to Claude Code');
    assert.equal(h.requests('GET /api/onboarding').length, 0);
    assert.equal(h.calls.filter(call => /status|whoami|probe/.test(call.url)).length, 0, 'no sign-in probes');

    // Sign in runs the agent's own login command in a terminal, in the workspace root.
    await button(byName['Claude Code']).onclick();
    assert.deepEqual(h.requests('POST /api/sessions').at(-1).body,
      {agent: 'claude', cwd: WORKSPACE, title: 'Claude Code sign-in', kind: 'login'});
    assert.equal(h.$('session-page').hidden, false, 'the sign-in terminal opens');
    assert.equal(h.requests('POST /api/onboarding').length, 0, 'signing in to one agent does not end setup');

    // Gemini has no CLI login command: Sign in opens a normal Gemini session.
    location.hash = '#/welcome/agent';
    router.render();
    await button(byName.Gemini).onclick();
    assert.deepEqual(h.requests('POST /api/sessions').at(-1).body,
      {agent: 'gemini', cwd: WORKSPACE, title: 'Gemini sign-in', kind: 'chat'});

    // A refusal from the host (for example an older OpenCode) is shown on the step.
    location.hash = '#/welcome/agent';
    router.render();
    h.route({'POST /api/sessions': () => fail(400, 'This OpenCode version has no CLI login command.', 'BAD_REQUEST')});
    await button(byName.OpenCode).onclick();
    assert.match(h.$('welcome-error').textContent, /no CLI login command/);
    assert.equal(button(byName.OpenCode).disabled, false);

    // The last step ticks only what is really done, and says plainly what is not.
    location.hash = '#/welcome/done';
    router.render();
    assert.equal(step(), 'done');
    assert.equal(h.$('welcome-count').textContent, 'Step 5 of 5');
    assert.equal(h.$('welcome-start').hidden, false);
    assert.equal(h.$('welcome-next').hidden, true);
    // Setup is over, so there is nothing left to skip: the only way on is the primary button.
    assert.equal(h.$('welcome-skip').hidden, true, 'the last step does not offer to skip setup');
    const summary = h.$('welcome-summary').children;
    assert.equal(summary.length, 3);
    assert.match(summary[0].text, /Done:.*Project/s, 'a folder is chosen, so it is ticked');
    assert.match(summary[1].text, /Done:.*Claude Code/s, 'the installed agents are named');
    assert.match(summary[2].text, /Not done:.*Your phone/s, 'no phone is paired, and the step says so rather than ticking it');
    // The mark a sighted reader sees must agree with the words a screen reader hears.
    assert.deepEqual(summary.map(row => row.children[0].textContent), ['\u2713', '\u2713', '\u2013'],
      'a tick is only for what is really done');
    assert.deepEqual(summary.map(row => row.classList.contains('done')), [true, true, false]);
    assert.deepEqual(summary.map(row => row.children[0].attributes['aria-hidden']), ['true', 'true', 'true'],
      'the mark is decoration; the words beside it carry the meaning');

    // An address that is not a step opens the first one rather than an empty page.
    location.hash = '#/welcome';
    router.render();
    assert.equal(step(), 'intro');

    // Skip is on every step: it saves "done" and goes to Sessions.
    await h.$('welcome-skip').onclick();
    assert.deepEqual(h.requests('POST /api/onboarding').at(-1).body, {done: true});
    assert.equal(location.hash, '#/sessions');
    assert.equal(h.$('sessions-page').hidden, false, 'Sessions shows at once');
    assert.equal(h.$('welcome-page').hidden, true);
    assert.equal(globalThis.document.activeElement, h.$('sessions-title'), 'focus lands on the Sessions heading');

    // Skip for now on the phone step goes on to the last step instead of leaving setup.
    location.hash = '#/welcome/phone';
    router.render();
    const beforeSkip = h.requests('POST /api/onboarding').length;
    await h.$('welcome-skip-step').onclick();
    assert.equal(location.hash, '#/welcome/done');
    assert.equal(h.requests('POST /api/onboarding').length, beforeSkip, 'skipping a step does not end setup');

    // Start your first session: done, then Sessions with the New session sheet open.
    await h.$('welcome-start').onclick();
    assert.equal(location.hash, '#/sessions');
    assert.equal(h.$('sessions-page').hidden, false);
    assert.equal(h.$('create-dialog').open, true);
    // The sheet was opened from New session, so closing it returns focus there, not to a hidden page.
    assert.equal(globalThis.document.activeElement, h.$('new-session'));

    // If saving fails, say so and stay.
    location.hash = '#/welcome';
    router.render();
    h.route({'POST /api/onboarding': () => fail(500, 'Could not save.', 'INTERNAL')});
    await h.$('welcome-skip').onclick();
    assert.equal(location.hash, '#/welcome');
    assert.match(h.$('welcome-next-error').textContent, /Could not save/, 'shown next to the actions, not in the agent list');
    assert.doesNotMatch(h.$('welcome-error').textContent, /Could not save/);

    // Agent status changes while the step is open: the list follows, without rebuilding
    // (and dropping focus) when nothing changed.
    location.hash = '#/welcome/agent';
    router.render();
    const before = h.$('welcome-agents').children;
    // The open step asks the host again by itself, so an agent installed in a terminal appears
    // without anyone pressing anything.
    const installed = AGENTS.map(agent => (agent.id === 'kiro' ? {...agent, installed: true} : agent));
    h.route({'GET /api/state': () => ({...state(true), sessions: [SESSION], agents: installed})});
    for (const timer of h.timers) await timer();
    await tick();
    const after = h.$('welcome-agents').children;
    assert.notEqual(after, before);
    assert(after[0].children.some(child => child.tag === 'button'), 'a newly installed agent gets Sign in');
    for (const timer of h.timers) await timer();
    await tick();
    assert.equal(h.$('welcome-agents').children, after, 'no rebuild without a change');

    // The poll leaves the other steps alone.
    store.state = state(true);
    location.hash = '#/welcome/folder';
    router.render();
    const folderRows = h.$('welcome-projects').children;
    for (const timer of h.timers) timer();
    assert.equal(h.$('welcome-projects').children, folderRows, 'the agent poll does not touch another step');
  }

  // ---- The agent step: the long tail folds away, a newly installed agent is noticed without
  // being asked, and an agent whose CLI cannot report sign-in says so instead of guessing.
  {
    browser('#/welcome/agent');
    const h = createHost();
    // A real first run: nothing is installed yet. Gemini CLI and Pi publish no status command.
    const bare = AGENTS.map(agent => ({...agent, installed: false,
      readiness: ['gemini', 'pi'].includes(agent.id) ? 'no_status_command' : 'unverified'}));
    let live = bare;
    h.route({
      'GET /api/state': () => ({...state(true), agents: live}),
      'GET /api/agent-controls': () => ({login: true, variant: 'standard'}),
    });
    store.state = {...state(true), agents: bare};
    bindWelcome();
    router.render();
    await tick();
    const rows = () => [...h.$('welcome-agents').children];
    const cards = () => rows().filter(item => !item.classList.contains('guide-more'));
    const toggle = () => rows().find(item => item.classList.contains('guide-more'))?.children[0];

    assert.deepEqual(cards().map(item => item.children[0].textContent), ['Kiro', 'Claude Code', 'Codex'],
      'nothing installed: only the three agents Aterus supports best are on screen');
    assert.equal(toggle().textContent, 'Show 3 more agents');
    assert.equal(toggle().attributes['aria-expanded'], 'false');

    // One row reveals the rest, and folds them away again, without moving the keyboard off it.
    await toggle().onclick();
    assert.deepEqual(cards().map(item => item.children[0].textContent), bare.map(agent => agent.name),
      'the row reveals every agent');
    assert.equal(toggle().textContent, 'Show fewer agents');
    assert.equal(toggle().attributes['aria-expanded'], 'true');
    assert.equal(globalThis.document.activeElement, toggle(), 'the keyboard stays on the row it opened');

    // An agent whose CLI publishes no sign-in check says that, rather than showing a tick or a
    // warning that neither would be true.
    assert.equal(readinessText({installed: true, readiness: 'no_status_command'}), 'Sign-in not reported by this CLI');
    for (const id of ['gemini', 'pi']) {
      assert.match(guide.signInGuide(id, id).text, /no command that reports whether you are signed in/,
        id + ': the step says plainly that Aterus cannot check it');
    }
    assert.doesNotMatch(guide.signInGuide('claude', 'Claude Code').text, /cannot show it here/,
      'an agent whose CLI does report sign-in carries no such caveat');

    // The subtitle and the credentials note sit one directly above the other, so they must
    // not open with the same sentence.
    const lead = h.$('welcome-lead').textContent;
    assert.ok(lead.length > 0, 'the agent step has a subtitle');
    assert.ok(!guide.CREDENTIALS_NOTE.startsWith(lead.trim()),
      'the agent step does not print its subtitle again in the note below it');

    // An agent installed in a terminal while this step is open is noticed by itself: no
    // "click refresh" anywhere on the step.
    assert.doesNotMatch(h.$('welcome-agent').text, /refresh/i);
    live = bare.map(agent => (agent.id === 'claude' ? {...agent, installed: true, readiness: 'login_required'} : agent));
    for (const timer of h.timers) await timer();
    await tick();
    const claude = cards().find(item => item.children[0].textContent === 'Claude Code');
    assert.equal(claude.children[1].textContent, 'Sign in required', 'the card changes on its own within 2 s');
    // What is ready to use comes first; the rest keep the order the host gave them.
    assert.equal(cards()[0].children[0].textContent, 'Claude Code',
      'the installed agent is listed before every agent that is not installed');
    assert.deepEqual(cards().slice(1).map(item => item.children[0].textContent),
      bare.filter(agent => agent.id !== 'claude').map(agent => agent.name),
      'the agents still to install keep their own order below it');
    await toggle().onclick();
  }

  // ---- The folder step adds folders with the computer's own dialog, or a typed path.
  {
    const ADDED = {id: 'w2', name: 'notes', path: '/Users/me/notes', default: false, pinned: false, used: null, missing: false};
    const LISTED = [{id: 'w1', name: 'code', path: '/Users/me/code', default: true, pinned: false, used: null, missing: false}];
    const withFolders = (extra = {}) => ({...state(true), workspaces: LISTED, platform: 'darwin', ...extra});
    const location = browser('#/welcome/folder');
    const h = createHost();
    store.state = withFolders();
    let added = false;
    h.route({
      'GET /api/state': () => withFolders({workspaces: added ? [...LISTED, ADDED] : LISTED}),
      'POST /api/workspaces/choose': () => { added = true; return {workspace: ADDED, workspaces: [...LISTED, ADDED]}; },
      'POST /api/workspaces/add': () => { added = true; return {workspace: ADDED, workspaces: [...LISTED, ADDED]}; },
    });
    bindWelcome();
    router.render();
    await tick();
    assert.deepEqual(h.$('welcome-projects').children.map(row => row.children[1].textContent), ['code']);

    // The computer's own folder dialog, with a line saying where to look while it is open.
    await h.$('welcome-choose').onclick();
    assert.equal(h.requests('POST /api/workspaces/choose').length, 1);
    assert.deepEqual(h.$('welcome-projects').children.map(row => row.children[1].textContent), ['code', 'notes']);
    assert.match(h.$('welcome-folder-status').textContent, /notes added/);
    assert.equal(h.$('welcome-choose').disabled, false, 'the button comes back whatever happened');
    assert.doesNotMatch(h.$('welcome-projects').text, /\/Users\/me/, 'still names only, never paths');

    // Cancelling the dialog says so and adds nothing.
    h.route({'POST /api/workspaces/choose': () => ({cancelled: true, workspaces: [...LISTED, ADDED]})});
    await h.$('welcome-choose').onclick();
    assert.match(h.$('welcome-folder-status').textContent, /No folder was added/);

    // A typed path, for a computer whose folder dialog Aterus cannot open.
    h.$('welcome-folder-input').value = '  /Users/me/notes  ';
    await h.$('welcome-folder-form').onsubmit({preventDefault() {}});
    assert.deepEqual(h.requests('POST /api/workspaces/add').at(-1).body, {path: '/Users/me/notes'});
    assert.equal(h.$('welcome-folder-input').value, '', 'the field is cleared for the next one');

    // An empty path is refused here, without asking the host.
    const asks = h.requests('POST /api/workspaces/add').length;
    h.$('welcome-folder-input').value = '   ';
    await h.$('welcome-folder-form').onsubmit({preventDefault() {}});
    assert.equal(h.requests('POST /api/workspaces/add').length, asks, 'nothing is sent');
    assert.match(h.$('welcome-folder-error').textContent, /Type the full path/);

    // A refusal from the host is shown on the step, not swallowed.
    h.route({'POST /api/workspaces/add': () => fail(400, 'That folder is inside your home folder.', 'BAD_REQUEST')});
    h.$('welcome-folder-input').value = '/Users/me';
    await h.$('welcome-folder-form').onsubmit({preventDefault() {}});
    assert.match(h.$('welcome-folder-error').textContent, /inside your home folder/);

    // A folder the computer can no longer reach is marked, not quietly listed as fine.
    const GONE = {id: 'w3', name: 'archive', path: '/Volumes/usb/archive', default: false, pinned: false, used: null, missing: true};
    store.state = withFolders({workspaces: [...LISTED, GONE]});
    router.render();
    const marks = h.$('welcome-projects').children.map(row => row.children[0].textContent);
    assert.deepEqual(marks, ['\u2713', '!'], 'a missing folder is marked differently from a usable one');
    const gone = h.$('welcome-projects').children[1];
    assert.match(gone.text, /Missing:/, 'and says so in words, not by colour alone');
    assert.match(gone.text, /archive/);

    // Windows has no folder dialog Aterus can open: the typed path is the only way.
    store.state = withFolders({platform: 'win32'});
    router.render();
    assert.equal(h.$('welcome-choose').hidden, true);
    assert.equal(h.$('welcome-folder-form').hidden, false, 'the typed path is always there');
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
    assert.match(kiro.text, /Official install page:\s+https:\/\/kiro\.dev\//, 'Help shows how to install a missing agent');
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
    assert.match(h.$('agent-signin').text, /Official install page:\s+https:\/\/kiro\.dev\//, 'install guidance instead');
  }


  // ---- The phone step, end to end: one pairing panel, hosted by the step, and a paired phone
  // carries the setup on by itself. No tunnel is started here; the panel is told access is
  // already on, as a configured HTTPS address would be.
  {
    const location = browser('#/welcome/phone');
    const h = createHost();
    store.state = state(true);
    let requests = [];
    h.route({
      'POST /api/onboarding': () => ({done: true}),
      'GET /api/state': () => state(true),
      'GET /api/folders': () => ({path: '', parent: null, truncated: false, folders: []}),
      'GET /api/devices': () => [],
      'GET /api/connect': () => ({connection: {state: 'ready', installed: true}, public_origin: 'https://example.trycloudflare.com'}),
      'GET /api/pair-requests': () => requests,
      'POST /api/pair-approve': () => ({state: 'approved'}),
    });
    const {phone} = bindDevices();
    bindWelcome();
    router.render();
    await tick();
    const step = () => h.$('welcome-wizard').dataset.step;
    assert.equal(step(), 'phone');
    assert.equal(h.$('phone-setup').parentElement, h.$('welcome-phone-host'));

    // The Devices page is hidden, and the panel still watches for a phone: the poll follows the
    // panel rather than the page it usually stands on.
    assert.equal(h.$('devices-page').hidden, true);
    requests = [{id: 'r9', name: 'Aryan phone', expires_at: Math.floor(Date.now() / 1000) + 300}];
    for (const timer of h.timers) await timer();
    await tick();
    const row = h.$('phone-requests').children[0];
    assert.ok(row, 'a phone that scanned is asked about inside the wizard');
    const [form] = row.children.filter(child => child.tag === 'form');
    const input = form.children[0].children[0];
    assert.equal(globalThis.document.activeElement, input,
      'the cursor is already in the code field: typing the six digits is the only thing left');

    // The sixth digit approves, and the step that is now finished gives way to the last one.
    requests = [];
    input.value = '123456';
    await input.oninput();
    await tick();
    assert.deepEqual(h.requests('POST /api/pair-approve').at(-1).body, {id: 'r9', code: '123456'});
    assert.equal(location.hash, '#/welcome/done', 'a paired phone moves the setup on by itself');
    assert.equal(step(), 'done');
    assert.equal(h.$('phone-setup').parentElement, h.$('devices-phone-home'), 'and the panel goes home');
    const summary = h.$('welcome-summary').children;
    assert.match(summary[2].text, /Done:.*Your phone/s, 'the last step ticks the phone that was just paired');
    assert.equal(summary[2].children[0].textContent, '\u2713');
    assert.deepEqual(h.requests('POST /api/connect/start'), [], 'and no tunnel was ever started');

    // Leaving setup from the phone step renders no further step, so nothing in the wizard can
    // put the panel back: the Devices page takes it home itself, heading and intro and all.
    location.hash = '#/welcome/phone';
    router.render();
    await tick();
    assert.equal(h.$('phone-setup-title').classList.contains('visually-hidden'), true);
    await h.$('welcome-skip').onclick();
    assert.equal(location.hash, '#/sessions');
    location.hash = '#/devices';
    router.render();
    await tick();
    assert.equal(h.$('phone-setup').parentElement, h.$('devices-phone-home'));
    assert.equal(h.$('phone-setup-title').classList.contains('visually-hidden'), false,
      'the panel is whole again on its own page, however setup was left');
    assert.equal(h.$('phone-intro').hidden, false);
    phone.reset();
  }

  console.log('PASS: guided setup — five steps, each its own address, with Back, a count, one task on screen and a way out; folders by name through the computer\'s dialog or a typed path; agents and sign-in; an honest last step; a Copy button on every command; the long tail of agents folded behind one row; installed agents listed first; the official install page a link and the only one; a newly installed agent noticed within 2 s with no refresh button; plain wording where a CLI reports no sign-in; the phone step hosts the one pairing panel, polls while it holds it, starts no tunnel by itself, and a paired phone carries the setup on; first-run redirect, owner only, Help reopen, shared sign-in guidance in setup, Help and New session; no probes (fixtures only)');
})().catch(error => { console.error(error); process.exit(1); });
