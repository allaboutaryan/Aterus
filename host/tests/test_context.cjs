// Portable context in the Handoff dialog: build with the chosen parts and size, preview as plain
// text, ask the agent for its reasons, save with edits before the handoff, saved list with
// owner-only Delete, and the session's "Context loaded" status. Fixtures only.
const assert = require('node:assert/strict');
const {createHost, fail, load, tick} = require('./fixtures/dom.cjs');

const DOC = {
  schema: 'aterus.context', version: 1, goal: 'Fix <b>login</b>', state: 'Tests fail',
  decisions: [], files_touched: [], commands: [], open_tasks: [], next_steps: ['Run tests', 'Ship'],
  snippets: [], provenance: {skeleton: 'aterus-transcript', agent_written: []},
  redactions: {count: 2, kinds: ['env-value', 'github-pat']},
  budget: {tokens_estimate: 1234, limit: 4000, trimmed: []},
};

(async () => {
  const h = createHost();
  const {store} = await load('store.js');
  store.state = {owner: false, sessions: []};
  const context = await load('views/context.js');
  let closed = 0;
  context.bindContext({sid: () => 's1', closeDialog: () => { closed += 1; }});
  h.route({'GET /api/context': () => ({contexts: []})});

  // Opening: no draft, no preview, instructions not marked optional.
  context.openContext('s1');
  await tick();
  assert.equal(h.$('context-preview').hidden, true);
  assert.equal(h.$('handoff-optional').hidden, true);
  assert.equal(context.hasContext(), false);
  assert.deepEqual(await context.contextForHandoff(), {}, 'no context: the old handoff');

  // Build with the chosen parts and size.
  for (const name of ['goal', 'state', 'decisions', 'files', 'next']) h.$('context-section-' + name).checked = true;
  h.$('context-section-commands').checked = false;
  h.$('context-budget').value = '8000';
  h.route({'POST /api/context/draft': () => ({draft: 'd'.repeat(16), context: DOC, ask_prompt: 'Please write aterus-context/dddd.json'})});
  await h.$('context-build').onclick();
  assert.deepEqual(h.requests('POST /api/context/draft')[0].body,
    {id: 's1', sections: ['goal', 'state', 'decisions', 'files', 'next'], budget: 8000});
  assert.equal(h.$('context-preview').hidden, false);
  assert.equal(h.$('context-summary').textContent, 'About 1,234 of 4,000 tokens · 2 secrets removed (env-value, github-pat)');
  assert.equal(h.$('context-goal').value, 'Fix <b>login</b>', 'shown as text');
  assert.equal(h.$('context-next').value, 'Run tests\nShip');
  assert.equal(JSON.parse(h.$('context-json').textContent).goal, 'Fix <b>login</b>');
  assert.equal(h.$('context-inline').disabled, false, 'small enough to go inline');
  assert.equal(h.$('handoff-optional').hidden, false);

  // Nothing chosen: said, nothing sent.
  for (const name of ['goal', 'state', 'decisions', 'files', 'next']) h.$('context-section-' + name).checked = false;
  await h.$('context-build').onclick();
  assert.equal(h.$('context-status').textContent, 'Choose at least one part to include.');
  assert.equal(h.requests('POST /api/context/draft').length, 1);

  // Ask the agent: the prompt goes to the composer of this session and the dialog closes; edits
  // made before are still there when it reopens.
  h.$('context-goal').value = 'Edited goal';
  h.$('context-ask').onclick();
  assert.equal(closed, 1);
  assert.equal(h.$('terminal-input').value, 'Please write aterus-context/dddd.json');
  // Coming back to the same session shows the draft again.
  context.openContext('s1');
  assert.equal(h.$('context-preview').hidden, false);
  assert.equal(h.$('context-goal').value, 'Edited goal');

  // Use what the agent wrote; an error is said in the status line.
  h.route({'POST /api/context/merge': () => fail(404, 'That context was not found.', 'CONTEXT_NOT_FOUND')});
  await h.$('context-merge').onclick();
  assert.equal(h.$('context-status').textContent, 'That context was not found.');
  const merged = {...DOC, goal: 'Fix login', provenance: {skeleton: 'aterus-transcript', agent_written: ['goal']},
    budget: {tokens_estimate: 5000, limit: 8000, trimmed: ['commands[0..3]']}};
  h.route({'POST /api/context/merge': () => ({draft: 'd'.repeat(16), context: merged})});
  await h.$('context-merge').onclick();
  assert.match(h.$('context-summary').textContent, /older items trimmed to fit · reasons from the agent$/);
  assert.equal(h.$('context-inline').disabled, true, 'too large to go inline');

  // The handoff saves it first, with the person's edits, then forgets the draft.
  h.$('context-goal').value = 'Fix the login bug';
  h.$('context-next').value = ' Run tests \n\nShip it\n';
  h.route({'POST /api/context/save': () => ({id: 'c'.repeat(24)})});
  assert.deepEqual(await context.contextForHandoff(), {context_id: 'c'.repeat(24), inline: false});
  assert.deepEqual(h.requests('POST /api/context/save')[0].body,
    {draft: 'd'.repeat(16), goal: 'Fix the login bug', next_steps: ['Run tests', 'Ship it']});
  // A failed handoff keeps it: the retry reuses the saved context instead of saving again.
  assert.equal(context.hasContext(), true);
  assert.deepEqual(await context.contextForHandoff(), {context_id: 'c'.repeat(24), inline: false});
  assert.equal(h.requests('POST /api/context/save').length, 1);
  context.handoffDone();
  assert.equal(context.hasContext(), false);

  // What the person is told after the handoff.
  assert.equal(context.handoffNotice({context_path: 'aterus-context/2026-12-10-fix-ab12cd.json', gitignore_hint: true}),
    'Saved the context to aterus-context/2026-12-10-fix-ab12cd.json. Review the prompt and send it. To keep it out of git, add aterus-context/ to your .gitignore.');
  assert.equal(context.handoffNotice({context_path: null}), 'Review the handoff prompt and send when the target agent is ready.');

  // Saved contexts: a download link each; Delete only for the owner.
  h.route({'GET /api/context': () => ({contexts: [{id: 'a'.repeat(24), created: 1765366200, size: 900, tokens: 300}]})});
  context.openContext('s2');
  await tick();
  const row = h.$('context-list').children[0];
  assert.equal(h.$('context-saved').hidden, false);
  assert.match(row.children[0].textContent, /about 300 tokens$/);
  assert.equal(row.children[1].attributes.href, '/api/context/file?id=' + 'a'.repeat(24));
  assert.equal(row.children.length, 2, 'no Delete on a phone');
  store.state = {owner: true, sessions: []};
  context.openContext('s2');
  await tick();
  const owned = h.$('context-list').children[0];
  assert.equal(owned.children[2].textContent, 'Delete');
  h.route({'POST /api/context/delete': () => ({ok: true}), 'GET /api/context': () => ({contexts: []})});
  await owned.children[2].onclick();
  assert.deepEqual(h.requests('POST /api/context/delete')[0].body, {id: 'a'.repeat(24)});
  assert.equal(h.$('context-saved').hidden, true);

  // The session status line.
  context.renderContextStatus('waiting');
  assert.equal(h.$('session-context').hidden, false);
  assert.match(h.$('session-context').textContent, /^Waiting for the agent/);
  context.renderContextStatus('loaded');
  assert.equal(h.$('session-context').textContent, 'Context loaded ✓');
  context.renderContextStatus('unconfirmed');
  assert.equal(h.$('session-context').textContent, 'Context not confirmed. Check the terminal.');
  context.renderContextStatus(null);
  assert.equal(h.$('session-context').hidden, true);

  console.log('PASS: portable context in Handoff: build with chosen parts and size, plain-text preview, ask the agent, merge, save with edits, saved list with owner-only Delete, Context loaded status (fixtures only)');
})().catch(error => {
  console.error(error);
  process.exit(1);
});
