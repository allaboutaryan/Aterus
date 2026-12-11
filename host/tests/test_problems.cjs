// Stable problem codes become fixed, friendly text. Nothing from agent output or raw host text
// is shown for a known code. Fixtures only.
const assert = require('node:assert/strict');
const {createHost, fail, load, tick} = require('./fixtures/dom.cjs');

(async () => {
  createHost();
  const {PROBLEMS, problemText, sessionProblem} = await load('problems.js');

  // Host error codes: fixed text, whatever message came with the code.
  for (const code of ['AGENT_NOT_INSTALLED', 'WORKSPACE_MISSING', 'SESSION_LIMIT', 'AGENT_START_FAILED',
    'NATIVE_SESSION_OPEN', 'NATIVE_SESSION_ACTIVE', 'NATIVE_SESSION_BUSY', 'WORKSPACE_OUTSIDE', 'WORKSPACE_UNKNOWN',
    'WORKSPACE_BUSY']) {
    assert.equal(typeof PROBLEMS[code], 'string', code + ' has fixed text');
    assert.equal(problemText({code, message: 'raw /Users/someone/secret'}), PROBLEMS[code]);
  }
  assert.match(PROBLEMS.SESSION_LIMIT, /End one/);
  // Unknown codes keep the host's (already scrubbed) message; nothing at all reads as empty.
  assert.equal(problemText({code: 'SOMETHING_NEW', message: 'Try again shortly.'}), 'Try again shortly.');
  assert.equal(problemText(null), '');

  // Session problems: sign-in agents get a Sign in button; chat sign-in agents get the command to type.
  const claude = sessionProblem('AGENT_SIGN_IN_REQUIRED', {id: 'claude', name: 'Claude Code'});
  assert.equal(claude.text, 'Claude Code needs you to sign in.');
  assert.deepEqual(claude.action, {label: 'Sign in to Claude Code', agent: 'claude', kind: 'login'});
  const gemini = sessionProblem('AGENT_SIGN_IN_REQUIRED', {id: 'gemini', name: 'Gemini'});
  assert.match(gemini.text, /Type \/auth in this session/);
  assert.equal(gemini.action, null, 'no button: signing in happens inside the session');
  const pi = sessionProblem('AGENT_SIGN_IN_REQUIRED', {id: 'pi', name: 'Pi'});
  assert.match(pi.text, /Type \/login in this session/);
  const coder = sessionProblem('OPENCODE_CODER_MISSING', {id: 'opencode', name: 'OpenCode'});
  assert.match(coder.text, /coder agent/);
  assert.equal(coder.action, null);
  // Codex refused a second writer on the same earlier session.
  assert.deepEqual(sessionProblem('NATIVE_SESSION_BUSY', {id: 'codex', name: 'Codex'}), {text: PROBLEMS.NATIVE_SESSION_BUSY, action: null});
  assert.equal(sessionProblem('', {id: 'claude', name: 'Claude Code'}), null);
  assert.equal(sessionProblem('UNKNOWN_CODE', {id: 'claude', name: 'Claude Code'}), null, 'unknown codes show nothing');

  // protect() shows the fixed text for a known code.
  {
    const h = createHost();
    const {protect} = await load('dom.js');
    h.route({'POST /api/sessions': () => fail(400, 'This CLI is not installed or is missing from PATH', 'AGENT_NOT_INSTALLED')});
    const {api} = await load('api.js');
    await protect(() => api('/api/sessions', {agent: 'claude'}), 'create-error')();
    await tick();
    assert.equal(h.$('create-error').textContent, PROBLEMS.AGENT_NOT_INSTALLED);
  }

  console.log('PASS: problem codes map to fixed friendly text; session problems offer Sign in or the in-session command; unknown codes fall back safely (fixtures only)');
})().catch(error => { console.error(error); process.exit(1); });
