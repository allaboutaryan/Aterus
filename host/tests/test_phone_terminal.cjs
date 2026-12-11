// A terminal that fits a phone: the key bar as data, the session menu, text size and pinch,
// copy mode, the growing composer, hardware keyboards and announcements. Fixtures only.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHost, load, tick} = require('./fixtures/dom.cjs');

function setGlobal(name, value) {
  Object.defineProperty(globalThis, name, {value, configurable: true, writable: true});
}

const FIX = {id: 's1', agent: 'claude', title: 'Fix the build', cwd: '/w/app', model: '', state: 'running', created: 1767225600};
const state = sessions => ({
  owner: true, device: 'This computer', workspace: '/w', instance: 'aaaa000000000001', sessions,
  agents: [{id: 'claude', name: 'Claude Code', installed: true}, {id: 'opencode', name: 'OpenCode', installed: true}],
});

let store = null;
const windowListeners = {};
const viewportListeners = {};
let coarse = true;
const saved = new Map();

function setup(sessions, {controls = {variant: 'standard', submit: '\r'}, current = () => ({state: 'running', problem: ''})} = {}) {
  const h = createHost();
  store.state = state(sessions);
  setGlobal('EventSource', undefined);
  setGlobal('navigator', {onLine: true, clipboard: {writeText: async text => { h.copied = text; }}});
  const location = {pathname: '/', search: '', hash: ''};
  setGlobal('location', location);
  setGlobal('history', {replaceState() {}, pushState(_, __, url) { location.hash = url.slice(url.indexOf('#')); }, back() {}});
  globalThis.document.documentElement = {dataset: {}};
  h.route({
    'GET /api/state': () => store.state,
    'GET /api/agent-controls': () => controls,
    'GET /api/output': () => ({data: '', offset: 0, ...current()}),
    'POST /api/input': () => ({ok: true}),
  });
  h.sent = () => h.requests('POST /api/input').map(call => call.body.text);
  return h;
}

(async () => {
  setGlobal('addEventListener', (type, fn) => { (windowListeners[type] ||= []).push(fn); });
  setGlobal('visualViewport', {addEventListener: (type, fn) => { (viewportListeners[type] ||= []).push(fn); }});
  setGlobal('matchMedia', query => ({matches: query.includes('coarse') ? coarse : false}));
  setGlobal('localStorage', {getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, String(value))});
  // Drafts belong in sessionStorage: they are the user's own words, gone when the tab closes.
  const drafts = new Map();
  setGlobal('sessionStorage', {
    getItem: key => drafts.get(key) ?? null,
    setItem: (key, value) => drafts.set(key, String(value)),
    removeItem: key => drafts.delete(key),
  });
  ({store} = await load('store.js'));
  const {keyLayout} = await load('keys.js');
  const terminal = await load('views/terminal.js');
  const {bindTerminal, closeTerminal, openTerminal, pollOutput, showSession, terminalState: view} = terminal;

  // ---- T2: the key bar is data, per agent: two rows of at most six keys.
  const standard = keyLayout('claude', {variant: 'standard'});
  assert.deepEqual(standard.bar.map(row => row.map(key => key.label)),
    [['Esc', 'Tab', '⇧Tab', '↑', '↓', 'Enter'], ['Ctrl+C', '←', '→', 'y', 'n', '⋯']]);
  const byLabel = layout => Object.fromEntries([...layout.bar.flat(), ...layout.more].map(key => [key.label, key]));
  const keys = byLabel(standard);
  for (const [label, bytes] of [['Esc', '\x1b'], ['Tab', '\t'], ['⇧Tab', '\x1b[Z'], ['↑', '\x1b[A'], ['↓', '\x1b[B'], ['Enter', '\r'],
    ['Ctrl+C', '\x03'], ['←', '\x1b[D'], ['→', '\x1b[C'], ['y', 'y'], ['n', 'n'],
    ['1 ↵', '1\r'], ['2 ↵', '2\r'], ['3 ↵', '3\r'], ['Ctrl+D', '\x04'], ['Ctrl+Z', '\x1a'], ['PgUp', '\x1b[5~'], ['PgDn', '\x1b[6~'], ['/', '/']]) {
    assert.equal(keys[label].send, bytes, label);
  }
  assert.equal(keys['⋯'].action, 'more', '⋯ opens the sheet; it sends nothing');
  assert.deepEqual(standard.more.map(key => key.label), ['1 ↵', '2 ↵', '3 ↵', 'Ctrl+D', 'Ctrl+Z', 'PgUp', 'PgDn', '/']);
  for (const key of [...standard.bar.flat(), ...standard.more]) assert.ok(key.name, key.label + ' has a spoken name');
  assert.equal(keys['⇧Tab'].name, 'Shift Tab');
  assert.ok(standard.bar.every(row => row.length <= 6));
  // Older OpenCode builds take their own control keys; they live in the sheet.
  const legacy = byLabel(keyLayout('opencode', {variant: 'legacy-go'}));
  assert.equal(legacy['Submit Ctrl+S'].send, '\x13');
  assert.equal(legacy['Models Ctrl+O'].send, '\x0f');
  assert.equal(legacy['Sessions Ctrl+A'].send, '\x01');
  assert.equal(legacy['Cancel Ctrl+X'].send, '\x18');
  assert.equal(byLabel(keyLayout('opencode', {variant: 'standard'}))['Submit Ctrl+S'], undefined);

  // ---- The session page, on a phone.
  let files = 0;
  {
    const h = setup([FIX]);
    bindTerminal({refresh: async () => {}, loadFiles: async () => { files++; }});
    await openTerminal(FIX);
    await pollOutput();

    // The rendered bar: two rows, each key a button with its spoken name.
    const rows = h.$('terminal-keys').children;
    assert.equal(rows.length, 2);
    assert.deepEqual(rows.map(row => row.children.map(button => button.textContent)), standard.bar.map(row => row.map(key => key.label)));
    const button = label => rows.flatMap(row => row.children).find(item => item.textContent === label);
    assert.equal(button('⇧Tab').getAttribute('aria-label'), 'Shift Tab');
    await button('⇧Tab').onclick(); await tick();
    assert.deepEqual(h.sent(), ['\x1b[Z']);
    // ⋯ opens the sheet of more keys; a key there is sent and the sheet closes.
    await button('⋯').onclick();
    assert.equal(h.$('keys-dialog').open, true);
    const more = h.$('more-keys').children;
    assert.deepEqual(more.map(item => item.textContent), standard.more.map(key => key.label));
    await more.find(item => item.textContent === 'PgUp').onclick(); await tick();
    assert.equal(h.sent().at(-1), '\x1b[5~');
    assert.equal(h.$('keys-dialog').open, false);

    // T1: the ⋯ menu holds Files, Copy text, Handoff, text size, Stop the agent and End session.
    h.$('session-menu-open').onclick();
    assert.equal(h.$('session-menu').open, true);
    await h.$('menu-files').onclick();
    assert.equal(files, 1, 'Project files opens from the menu');
    assert.equal(h.$('session-menu').open, false);
    // Stopping is the first thing users look for: Esc, said in words, above End session.
    h.$('session-menu-open').onclick();
    assert.equal(h.$('menu-stop').hidden, false, 'Stop shows while the agent runs');
    await h.$('menu-stop').onclick();
    await tick();
    assert.equal(h.sent().at(-1), '\x1b', 'Stop sends Esc, the key that interrupts an agent');
    assert.equal(h.$('session-menu').open, false, 'the menu closes behind it');
    h.$('session-menu-open').onclick();
    h.$('menu-end').onclick();
    assert.equal(h.$('session-menu').open, false);
    assert.equal(h.$('end-dialog').open, true, 'End session still asks first');
    h.$('end-cancel').onclick();

    // T3: A− / A+ change the text size at once, stay within 12–16 px and are remembered.
    const size = () => view.terminal.options.fontSize;
    const start = size();
    h.$('font-larger').onclick();
    assert.equal(size(), start + 1);
    assert.equal(h.$('font-size-value').textContent, (start + 1) + ' px');
    assert.equal(saved.get('aterus-terminal-font-size'), String(start + 1));
    for (let i = 0; i < 6; i++) h.$('font-larger').onclick();
    assert.equal(size(), 16);
    assert.equal(h.$('font-larger').disabled, true);
    for (let i = 0; i < 6; i++) h.$('font-smaller').onclick();
    assert.equal(size(), 12);
    assert.equal(h.$('font-smaller').disabled, true);
    assert.equal(h.$('font-larger').disabled, false);

    // Pinch on the terminal: spreading two fingers makes the text bigger, and it is kept.
    const output = h.$('output');
    const touches = (...xs) => ({touches: xs.map(x => ({clientX: x, clientY: 0}))});
    output.dispatch('touchstart', touches(0, 100));
    output.dispatch('touchmove', touches(0, 125));
    assert.equal(size(), 15, '12 px × 1.25');
    output.dispatch('touchmove', touches(0, 400));
    assert.equal(size(), 16, 'never above 16');
    output.dispatch('touchend', touches());
    assert.equal(saved.get('aterus-terminal-font-size'), '16');
    output.dispatch('touchstart', touches(0));
    output.dispatch('touchmove', touches(40));
    assert.equal(size(), 16, 'one finger scrolls; it never resizes');

    // T4: Copy text shows the last lines as plain text, wrapped lines joined.
    const lines = ['first  ', 'second', ' half', 'last'];
    view.terminal.buffer = {active: {length: lines.length, getLine: i => ({isWrapped: i === 2, translateToString: trim => (trim ? lines[i].trimEnd() : lines[i])})}};
    h.$('session-menu-open').onclick();
    h.$('menu-copy').onclick();
    assert.equal(h.$('session-menu').open, false);
    assert.equal(h.$('copy-dialog').open, true);
    assert.equal(h.$('copy-text').value, 'first\nsecond half\nlast');
    await h.$('copy-all').onclick();
    assert.equal(h.copied, 'first\nsecond half\nlast');
    assert.equal(h.$('copy-status').textContent, 'Copied.');
    // Only the last 500 lines.
    view.terminal.buffer = {active: {length: 600, getLine: i => ({isWrapped: false, translateToString: () => 'line ' + i})}};
    h.$('menu-copy').onclick();
    const copied = h.$('copy-text').value.split('\n');
    assert.equal(copied.length, 500);
    assert.equal(copied[0], 'line 100');
    // No clipboard: say how to copy instead of failing quietly.
    globalThis.navigator.clipboard = undefined;
    await h.$('copy-all').onclick();
    assert.match(h.$('copy-status').textContent, /Select the text/);
    h.$('copy-close').onclick();
    assert.equal(h.$('copy-dialog').open, false);
    assert.equal(h.$('copy-text').value, '', 'terminal text does not linger in the page once closed');

    // T5: Enter sends; Shift+Enter is a new line; text on several lines arrives as one message.
    const field = h.$('terminal-input');
    const key = (name, extra = {}) => { let prevented = false; field.dispatch('keydown', {key: name, shiftKey: false, isComposing: false, preventDefault() { prevented = true; }, ...extra}); return prevented; };
    field.value = 'hello';
    assert.equal(key('Enter'), true);
    await tick();
    assert.equal(h.sent().at(-1), 'hello\r');
    assert.equal(field.value, '');
    field.value = 'hello again';
    key('Enter', {repeat: true}); await tick();
    assert.equal(h.sent().at(-1), 'hello\r', 'a held Enter does not send again');
    key('Enter', {keyCode: 229}); await tick();
    assert.equal(h.sent().at(-1), 'hello\r', 'Enter that confirms an input-method word (Safari) does not send');
    // A fast second Enter finds the box already empty, so nothing is sent twice.
    const before = h.sent().length;
    key('Enter'); key('Enter'); await tick();
    assert.equal(h.sent().length, before + 1);
    field.value = 'two';
    assert.equal(key('Enter', {shiftKey: true}), false, 'Shift+Enter adds a line');
    assert.equal(key('Enter', {isComposing: true}), false, 'Enter that ends dictation or composition does not send');
    await tick();
    assert.equal(h.sent().at(-1), 'hello again\r', 'neither of those sent anything');
    view.terminal.modes = {bracketedPasteMode: true};
    field.value = 'line one\nline two';
    key('Enter'); await tick();
    assert.equal(h.sent().at(-1), '\x1b[200~line one\nline two\x1b[201~\r', 'pasted as one message when the agent supports it');
    view.terminal.modes = {bracketedPasteMode: false};
    field.value = 'line one\n\nline two';
    key('Enter'); await tick();
    assert.equal(h.sent().at(-1), 'line one line two\r', 'otherwise joined, so it never sends early');
    field.value = 'dictated\n';
    key('Enter'); await tick();
    assert.equal(h.sent().at(-1), 'dictated\r', 'a trailing line break is just the end of the message');
    view.terminal.modes = {bracketedPasteMode: true};
    field.value = 'a\x1b[201~b\nc';
    key('Enter'); await tick();
    assert.equal(h.sent().at(-1), '\x1b[200~a[201~b\nc\x1b[201~\r', 'text cannot end the paste early');

    // T2: a hardware keyboard hides the bar on a touch device; the on-screen keyboard brings it back.
    const root = globalThis.document.documentElement;
    root.dataset.keyboard = 'closed';
    windowListeners.keydown.forEach(fn => fn({key: 'a', isComposing: false}));
    assert.equal(root.dataset.hardwareKeyboard, 'on');
    root.dataset.keyboard = 'open';
    viewportListeners.resize.forEach(fn => fn());
    assert.equal(root.dataset.hardwareKeyboard, undefined);
    windowListeners.keydown.forEach(fn => fn({key: 'b', isComposing: false}));
    assert.equal(root.dataset.hardwareKeyboard, undefined, 'typing on the on-screen keyboard keeps the bar');
    root.dataset.keyboard = 'closed';
    windowListeners.keydown.forEach(fn => fn({key: 'Unidentified', isComposing: false}));
    assert.equal(root.dataset.hardwareKeyboard, undefined);
    // A tap on the message box or terminal means the on-screen keyboard: the bar comes back,
    // even where the browser does not shrink the visual viewport for it.
    windowListeners.keydown.forEach(fn => fn({key: 'a', isComposing: false}));
    assert.equal(root.dataset.hardwareKeyboard, 'on');
    field.dispatch('pointerdown', {pointerType: 'touch'});
    assert.equal(root.dataset.hardwareKeyboard, undefined);
    windowListeners.keydown.forEach(fn => fn({key: 'a', isComposing: false}));
    h.$('output').dispatch('pointerdown', {pointerType: 'mouse'});
    assert.equal(root.dataset.hardwareKeyboard, 'on', 'a mouse click is not a tap');
    h.$('output').dispatch('pointerdown', {pointerType: 'touch'});
    assert.equal(root.dataset.hardwareKeyboard, undefined);
    coarse = false;
    windowListeners.keydown.forEach(fn => fn({key: 'a', isComposing: false}));
    assert.equal(root.dataset.hardwareKeyboard, undefined, 'a desktop keeps its key bar');
    coarse = true;

    // T1: the "going back" tip shows until dismissed, then stays away (it lives in Help).
    assert.equal(h.$('session-note').hidden, false);
    h.$('session-note-dismiss').onclick();
    assert.equal(h.$('session-note').hidden, true);
    closeTerminal();
    await openTerminal(FIX);
    await pollOutput();
    assert.equal(h.$('session-note').hidden, true, 'dismissed once, gone for good on this device');

    // Keys work only while the session runs. A1: its end is announced once, as it happens.
    let now = 'running';
    h.route({'GET /api/output': () => ({data: '', offset: 0, state: now, problem: ''})});
    now = 'exited';
    await pollOutput();
    assert.ok(h.$('terminal-keys').children.flatMap(row => row.children).every(item => item.disabled));
    assert.ok(h.$('more-keys').children.every(item => item.disabled));
    assert.equal(h.$('session-announce').textContent, 'This session has finished.');
    // Leaving the session closes every sheet it opened, and the copied text with it.
    for (const id of ['session-menu', 'keys-dialog', 'copy-dialog', 'handoff-dialog']) h.$(id).open = true;
    h.$('copy-text').value = 'secret-ish output';
    closeTerminal();
    for (const id of ['session-menu', 'keys-dialog', 'copy-dialog', 'handoff-dialog']) assert.equal(h.$(id).open, false, id);
    assert.equal(h.$('copy-text').value, '');
  }

  // Opening a session that already ended announces nothing new; the page says it.
  {
    const h = setup([{...FIX, state: 'exited'}], {current: () => ({state: 'exited', problem: ''})});
    await openTerminal({...FIX, state: 'exited'});
    await pollOutput();
    assert.equal(h.$('session-announce').textContent, '');
    closeTerminal();
  }

  // Older OpenCode builds get their keys in the sheet.
  {
    const h = setup([{...FIX, agent: 'opencode'}], {controls: {variant: 'legacy-go', submit: '\x13'}});
    await openTerminal({...FIX, agent: 'opencode'});
    assert.ok(h.$('more-keys').children.some(item => item.textContent === 'Submit Ctrl+S'));
    closeTerminal();
  }

  // ---- Markup: one-row phone header with the ⋯ menu; a textarea composer; no static key markup.
  // ---- T9: the first five minutes on a phone: text size, the tip, and a kept draft.
  {
    saved.delete('aterus-terminal-font-size');
    saved.delete('aterus-tip-session-note');
    const h = setup([FIX]);
    bindTerminal({refresh: async () => {}, loadFiles: async () => {}});
    const wasMatchMedia = globalThis.matchMedia;
    setGlobal('matchMedia', query => ({matches: query.includes('coarse') ? coarse : query.includes('max-width: 640px')}));
    await openTerminal(FIX);
    // 12px broke long lines mid-word at 390px; a phone starts one step larger.
    assert.equal(view.terminal.options.fontSize, 13, 'a phone starts at 13px');
    // The "going back keeps it running" tip is dismissed once on this device.
    assert.equal(h.$('session-note').hidden, false);
    h.$('session-note-dismiss').onclick();
    assert.equal(saved.get('aterus-tip-session-note'), 'seen');
    // A half-typed message survives leaving the session, and belongs to that session alone.
    const box = h.$('terminal-input');
    box.value = 'half a thought';
    box.dispatch('input', {});
    assert.equal(drafts.get('aterus-draft-s1'), 'half a thought');
    closeTerminal();
    await openTerminal({...FIX, id: 's2', title: 'Another'});
    assert.equal(h.$('session-note').hidden, true, 'the tip does not come back for the next session');
    assert.equal(h.$('terminal-input').value, '', 'another session does not inherit the draft');
    closeTerminal();
    await openTerminal(FIX);
    assert.equal(h.$('terminal-input').value, 'half a thought', 'the draft comes back with its session');
    h.$('terminal-input').value = 'now it goes';
    await h.$('input-form').onsubmit({preventDefault() {}});
    await tick();
    assert.equal(h.sent().at(-1), 'now it goes\r');
    assert.equal(drafts.get('aterus-draft-s1'), undefined, 'a sent message is not left as a draft');
    setGlobal('matchMedia', wasMatchMedia);
  }

  // ---- T10: the answer bar, for a question the host can name.
  {
    const {answerOptions} = await load('keys.js');
    // Only keys proved in the agent's own source are offered, and only for the question asked.
    assert.deepEqual(answerOptions('codex-command').map(choice => [choice.label, choice.send]),
      [['Yes', 'y'], ["Yes, don't ask again", 'a'], ['No', 'd']]);
    assert.deepEqual(answerOptions('codex-edits').map(choice => choice.send), ['y', 'a'],
      'the edits prompt has no decline key of its own, so none is offered');
    assert.deepEqual(answerOptions('gemini-change'), [], 'an agent whose keys are unproven keeps the key bar');
    assert.deepEqual(answerOptions('signal'), [], 'an announced question says nothing about its choices');
    assert.deepEqual(answerOptions(''), []);
    // Voice control says the words on the button, so the spoken name has to contain them.
    for (const question of ['codex-command', 'codex-permissions', 'codex-edits']) {
      const options = answerOptions(question);
      assert.ok(options.length >= 2, question + ' offers at least a yes and one more');
      for (const choice of options) {
        assert.ok(choice.name.includes(choice.label), question + ': the spoken name keeps the words on the button');
        assert.ok(choice.send.length === 1, question + ': one proven key, sent as the agent expects it');
      }
    }

    const waiting = {...FIX, attention: true, question: 'codex-command'};
    const h = setup([waiting]);
    bindTerminal({refresh: async () => {}, loadFiles: async () => {}});
    const hook = store.stateHooks.at(-1);
    await showSession(waiting);
    assert.equal(h.$('answer-bar').hidden, false, 'a waiting session offers its answers');
    const choices = h.$('answer-options').children;
    assert.deepEqual(choices.map(button => button.textContent), ['Yes', "Yes, don't ask again", 'No']);
    assert.equal(choices[2].getAttribute('aria-label'), 'No, continue without running it',
      'the spoken name says what No does, in the agent own wording');
    assert.ok(choices.every(button => button.type === 'button'), 'the bar never submits the composer');
    assert.equal(globalThis.document.activeElement, choices[0], 'a waiting session opens with its first answer in reach');
    // A tap sends that agent own key. The choices go with the tap, not at the next refresh, so
    // there is no moment where a stale choice can be tapped again; the confirmation outlives
    // them, which is why it sits outside the bar.
    await choices[1].onclick();
    await tick();
    assert.equal(h.sent().at(-1), 'a');
    assert.equal(h.$('answer-bar').hidden, true, 'the choices go with the answer');
    assert.equal(h.$('answer-options').children.length, 0);
    assert.equal(h.$('answer-sent').textContent, 'Sent. Waiting for the agent…');
    // The refresh that follows agrees, and takes the confirmation with it.
    hook({sessions: [{...waiting, attention: false, question: ''}]});
    assert.equal(h.$('answer-bar').hidden, true, 'the bar goes once the question is answered');
    assert.equal(h.$('answer-sent').textContent, '');
    assert.equal(h.$('answer-options').children.length, 0);

    // Answering in words does the same: anything sent answers the question that was on screen,
    // which is the rule the computer applies to its own flag.
    hook({sessions: [waiting]});
    assert.equal(h.$('answer-bar').hidden, false, 'the question asked again is offered again');
    await terminal.send('y');
    await tick();
    assert.equal(h.sent().at(-1), 'y');
    assert.equal(h.$('answer-bar').hidden, true, 'typing the answer clears the choices too');
    // A waiting session Aterus cannot read shows no bar; the key bar answers it as before.
    hook({sessions: [{...waiting, question: 'signal'}]});
    assert.equal(h.$('answer-bar').hidden, true);
    closeTerminal();
  }

  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert.match(html, /<button id="session-menu-open" type="button" class="icon-button[^"]*" aria-haspopup="dialog" aria-label="Session menu">/);
  assert.match(html, /<textarea id="terminal-input"[^>]*placeholder="Message the agent…"/);
  assert.match(html, /<button id="menu-stop" type="button" class="menu-item">Stop the agent \(Esc\)<\/button>/);
  // T10: the answers sit above the composer, so a thumb reaches them first.
  assert.ok(html.indexOf('id="answer-bar"') < html.indexOf('id="input-form"'), 'the answers come before the composer');
  assert.match(html, /<div id="answer-bar" class="answer-bar" role="group" aria-labelledby="answer-title" hidden>/);
  assert.match(html, /<p id="answer-sent" class="answer-sent" role="status"><\/p>/, 'the confirmation is announced');
  assert.match(html, /<div id="terminal-keys" class="terminal-controls" role="group" aria-label="Terminal keys"><\/div>/);
  assert.doesNotMatch(html, /data-key=/, 'keys come from keys.js');
  for (const id of ['session-menu', 'keys-dialog', 'copy-dialog']) assert.match(html, new RegExp('<dialog id="' + id + '" [^>]*aria-labelledby='));
  assert.match(html, /<p id="session-announce" class="visually-hidden" role="status"><\/p>/);
  const sw = fs.readFileSync(path.join(__dirname, '../public/sw.js'), 'utf8');
  for (const file of ['/js/keys.js', '/js/views/session-tools.js']) assert.ok(sw.includes("'" + file + "'"), 'the offline shell includes ' + file);

  console.log('PASS: key bar as data per agent (two rows, ⋯ sheet, OpenCode keys), answer bar for a named question, session menu, text size and pinch, copy mode, growing composer with safe multi-line send, hardware keyboard, one-time tip, end announcement (fixtures only)');
})().catch(error => { console.error(error); process.exit(1); });
