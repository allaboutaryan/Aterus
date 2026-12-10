// An ended session offers a next step instead of a page of disabled controls, and a sign-in
// session leads back to the session that needed it. Fixtures only.
const assert = require('node:assert/strict');
const {createHost, load, tick} = require('./fixtures/dom.cjs');

function setGlobal(name, value) {
  Object.defineProperty(globalThis, name, {value, configurable: true, writable: true});
}

const FIX = {id: 's1', agent: 'claude', title: 'Fix the build', cwd: '/w/app', model: '', state: 'running', created: 1767225600};
const state = sessions => ({
  owner: true, device: 'This computer', workspace: '/w', instance: 'aaaa000000000001', sessions,
  agents: [{id: 'claude', name: 'Claude Code', installed: true, version: '2.1.0', readiness: 'unverified'}],
});

let store = null;

function setup(sessions, output) {
  const h = createHost();
  store.state = state(sessions);
  setGlobal('EventSource', undefined);
  setGlobal('addEventListener', () => {});
  setGlobal('navigator', {onLine: true});
  const location = {pathname: '/', search: '', hash: ''};
  setGlobal('location', location);
  setGlobal('history', {
    replaceState(_, __, url) { location.hash = url.includes('#') ? url.slice(url.indexOf('#')) : ''; },
    pushState(_, __, url) { location.hash = url.slice(url.indexOf('#')); },
    back() {},
  });
  h.route({
    'GET /api/state': () => store.state,
    'GET /api/agent-controls': () => ({login: true, variant: 'standard', submit: '\r'}),
    'GET /api/output': ({query}) => ({data: '', offset: Number(query.get('offset')), ...output()}),
  });
  return h;
}

(async () => {
  ({store} = await load('store.js'));
  const {closeTerminal, openTerminal, pollOutput, showSession, terminalState: view} = await load('views/terminal.js');

  // Running: composer and keys show, the ended card does not.
  {
    let current = {state: 'running', problem: ''};
    const h = setup([FIX], () => current);
    await openTerminal(FIX);
    await pollOutput();
    assert.equal(h.$('session-ended').hidden, true);
    assert.equal(h.$('input-form').hidden, false);
    assert.equal(h.$('terminal-keys').hidden, false);

    // The agent finishes: the card replaces the composer and keys, the running-only note goes,
    // and an "Ending session…" toast does not linger over the card.
    h.$('toast').textContent = 'Ending session…';
    h.$('toast').classList.remove('hidden');
    h.$('terminal-input').focus();
    current = {state: 'exited', problem: ''};
    await pollOutput();
    assert.equal(h.$('toast').classList.contains('hidden'), true, 'the card says it has ended');
    assert.equal(h.$('session-ended').hidden, false);
    assert.match(h.$('session-ended-text').textContent, /finished/i);
    assert.equal(h.$('input-form').hidden, true);
    assert.equal(h.$('terminal-keys').hidden, true);
    assert.equal(h.$('session-note').hidden, true, '"Going back keeps the agent running" no longer applies');
    assert.equal(h.$('stop-session').hidden, true);
    assert.equal(h.$('ended-return').hidden, true, 'no sign-in to return from');
    assert.equal(globalThis.document.activeElement, h.$('ended-again'), 'focus moves from the hidden composer to the next step');

    // "Start a new session like this": same agent, folder and model, then open it.
    const again = {...FIX, id: 's2', state: 'running'};
    let started = null;
    h.route({'POST /api/sessions': ({body}) => { started = body; store.state = state([again, {...FIX, state: 'exited'}]); return again; }});
    current = {state: 'running', problem: ''};
    await h.$('ended-again').onclick();
    await tick();
    assert.deepEqual(started, {agent: 'claude', cwd: '/w/app', model: '', title: 'Fix the build'});
    assert.equal(h.$('terminal-error').textContent, '');
    assert.equal(view.selected.id, 's2');
    assert.equal(h.$('session-ended').hidden, true);
    closeTerminal();
  }

  // On a phone a session has no path, only its project and folder: "one like this" starts there.
  {
    const phone = {id: 'p1', agent: 'claude', title: 'Phone fix', workspace: 'w2', project: 'site', folder: 'app', model: '',
      state: 'exited', created: 1767225600};
    const h = setup([phone], () => ({state: 'exited', problem: ''}));
    store.state.owner = false;
    await openTerminal(phone);
    await pollOutput();
    let started = null;
    h.route({'POST /api/sessions': ({body}) => { started = body; return {...phone, id: 'p2', state: 'running'}; }});
    await h.$('ended-again').onclick();
    await tick();
    assert.deepEqual(started, {agent: 'claude', workspace: 'w2', folder: 'app', model: '', title: 'Phone fix'});
    closeTerminal();
  }

  // Each end state reads plainly.
  for (const [ended, text] of [['stopped', /ended/i], ['failed', /stopped with an error/i], ['interrupted', /interrupted/i]]) {
    const h = setup([FIX], () => ({state: ended, problem: ''}));
    await openTerminal({...FIX, state: ended});
    await pollOutput();
    assert.match(h.$('session-ended-text').textContent, text, ended);
    closeTerminal();
  }

  // A sign-in session opened again later (after a reload): starting "one like this" would start
  // an ordinary session under a sign-in title, so it is not offered.
  {
    const login = {...FIX, id: 'L0', title: 'Claude Code sign-in', kind: 'login', state: 'exited'};
    const h = setup([login], () => ({state: 'exited', problem: ''}));
    await openTerminal(login);
    await pollOutput();
    assert.equal(h.$('ended-again').hidden, true);
    assert.equal(h.$('ended-back').hidden, false);
    closeTerminal();
  }

  // A detached live view: the original keeps running, so no "start again".
  {
    const live = {...FIX, id: 'v1', attachment_kind: 'opencode-live', state: 'detached'};
    const h = setup([live], () => ({state: 'detached', problem: ''}));
    await openTerminal(live);
    await pollOutput();
    assert.match(h.$('session-ended-text').textContent, /keeps running/);
    assert.equal(h.$('ended-again').hidden, true);
    closeTerminal();
  }

  // Sign-in: the session that needed it is remembered; the sign-in session says what it is
  // and, once it ends, offers the way back.
  {
    let current = {state: 'running', problem: 'AGENT_SIGN_IN_REQUIRED'};
    const login = {id: 'L1', agent: 'claude', title: 'Claude Code sign-in', cwd: '/w', model: '', state: 'running', created: 1767225700};
    const h = setup([FIX], () => current);
    h.route({'POST /api/sessions': ({body}) => {
      assert.equal(body.kind, 'login');
      store.state = state([login, FIX]);
      current = {state: 'running', problem: ''};
      return login;
    }});
    await showSession(FIX);
    await pollOutput();
    assert.equal(h.$('session-problem').hidden, false);
    await h.$('session-problem-action').onclick();
    await tick();
    assert.equal(view.selected.id, 'L1');
    assert.equal(h.$('terminal-agent').textContent, 'CLAUDE CODE · SIGN-IN');

    current = {state: 'exited', problem: ''};
    await pollOutput();
    assert.equal(h.$('ended-return').hidden, false);
    assert.equal(h.$('ended-return').textContent, 'Back to “Fix the build”');
    assert.equal(h.$('ended-again').hidden, true, 'starting another sign-in is not the next step');
    current = {state: 'running', problem: ''};
    await h.$('ended-return').onclick();
    await tick();
    assert.equal(view.selected.id, 's1', 'back in the session that needed sign-in');
    closeTerminal();
  }

  console.log('session end tests passed');
})().catch(error => { console.error(error); process.exit(1); });
