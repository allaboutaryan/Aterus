// Settings page: theme choice and terminal text size. Fixtures only.
const assert = require('node:assert/strict');
const {Element, createHost, fail, load} = require('./fixtures/dom.cjs');

function setGlobal(name, value) {
  Object.defineProperty(globalThis, name, {value, configurable: true, writable: true});
}

function storage(initial = {}) {
  const data = {...initial};
  return {data, getItem: key => (key in data ? data[key] : null), setItem: (key, value) => { data[key] = String(value); },
    removeItem: key => { delete data[key]; }};
}

const phone = matches => () => ({matches});

(async () => {
  const preferences = await load('preferences.js');

  // ---- Terminal text size: 12–16 only, 13 everywhere until the reader changes it. A phone
  // started at 12, which broke long agent lines mid-word at 390px.
  setGlobal('matchMedia', phone(false));
  setGlobal('localStorage', storage());
  assert.equal(preferences.terminalFontSize(), 13, 'desktop default');
  setGlobal('matchMedia', phone(true));
  assert.equal(preferences.terminalFontSize(), 13, 'phone default');
  // Only an exact integer string from 12 to 16 counts; Number() would accept the rest.
  for (const bad of ['11', '17', '13.5', 'big', '', '13.0', '1.3e1', '0xD', ' 14', '014', '+15']) {
    setGlobal('localStorage', storage({'aterus-terminal-font-size': bad}));
    assert.equal(preferences.terminalFontSize(), 13, 'invalid stored size ignored: ' + bad);
    assert.throws(() => preferences.setTerminalFontSize(bad), /12 to 16/);
  }
  const store = storage();
  setGlobal('localStorage', store);
  assert.equal(preferences.setTerminalFontSize('15'), 15);
  assert.deepEqual(store.data, {'aterus-terminal-font-size': '15'}, 'only the size is stored');
  assert.equal(preferences.terminalFontSize(), 15);
  setGlobal('localStorage', {getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }});
  assert.equal(preferences.terminalFontSize(), 13, 'storage failures fall back to the default');
  assert.equal(preferences.setTerminalFontSize(14), 14, 'storage failures do not break the setting');

  // ---- Terminal screen reader mode: off unless exactly "on" is stored.
  setGlobal('localStorage', storage());
  assert.equal(preferences.terminalScreenReader(), false, 'off by default');
  for (const bad of ['true', '1', 'ON', 'yes', '']) {
    setGlobal('localStorage', storage({'aterus-terminal-screen-reader': bad}));
    assert.equal(preferences.terminalScreenReader(), false, 'only "on" enables it: ' + bad);
  }
  const reader = storage();
  setGlobal('localStorage', reader);
  preferences.setTerminalScreenReader(true);
  assert.deepEqual(reader.data, {'aterus-terminal-screen-reader': 'on'});
  assert.equal(preferences.terminalScreenReader(), true);
  preferences.setTerminalScreenReader(false);
  assert.equal(reader.data['aterus-terminal-screen-reader'], 'off');

  // ---- Settings view: theme radios drive AterusTheme; size applies to an open terminal.
  const host = createHost();
  const radios = ['system', 'light', 'dark'].map(value => Object.assign(new Element('input'), {value, name: 'theme'}));
  document.querySelectorAll = selector => (selector === 'input[name="theme"]' ? radios : []);
  const chosen = [];
  setGlobal('AterusTheme', {preference: () => 'dark', set: value => chosen.push(value)});
  setGlobal('localStorage', storage({'aterus-terminal-font-size': '14'}));
  setGlobal('matchMedia', phone(false));
  const {bindSettings} = await load('views/settings.js');
  const {terminalState} = await load('views/terminal.js');
  bindSettings();
  assert.deepEqual(radios.map(radio => radio.checked), [false, false, true], 'stored theme is selected');
  radios[1].checked = true; radios[1].onchange();
  radios[0].checked = false; radios[0].onchange();
  assert.deepEqual(chosen, ['light'], 'only a checked radio changes the theme');

  const size = host.$('terminal-font-size');
  assert.equal(size.value, '14', 'stored size is shown');
  terminalState.terminal = {options: {fontSize: 14}};
  size.value = '16'; await size.onchange();
  assert.equal(terminalState.terminal.options.fontSize, 16, 'open terminal updates immediately');
  assert.equal(localStorage.getItem('aterus-terminal-font-size'), '16');
  terminalState.terminal = null;

  // Screen reader mode: the checkbox shows the stored choice and applies to an open terminal.
  const toggle = host.$('terminal-screen-reader');
  assert.equal(toggle.checked, false);
  terminalState.terminal = {options: {screenReaderMode: false}};
  toggle.checked = true; await toggle.onchange();
  assert.equal(terminalState.terminal.options.screenReaderMode, true, 'open terminal switches immediately');
  assert.equal(localStorage.getItem('aterus-terminal-screen-reader'), 'on');
  terminalState.terminal = null;

  // + File @ mentions: one checkbox per verified agent, off by default, stored per agent.
  for (const id of ['claude', 'gemini', 'kiro']) assert.equal(host.$('ref-mention-' + id).checked, false, id + ' starts off');
  const claudeMention = host.$('ref-mention-claude');
  claudeMention.checked = true; claudeMention.onchange();
  assert.equal(localStorage.getItem('aterus.refMode.claude'), 'on');
  assert.equal(localStorage.getItem('aterus.refMode.gemini'), null, 'other agents are untouched');
  claudeMention.checked = false; claudeMention.onchange();
  assert.equal(localStorage.getItem('aterus.refMode.claude'), null);

  // New terminals start with the stored choice.
  const {openTerminal} = await load('views/terminal.js');
  const shared = await load('store.js');
  shared.store.state = {agents: [{id: 'claude', name: 'Claude Code', installed: true}], sessions: []};
  host.route({'GET /api/agent-controls': () => ({variant: 'standard'}), 'GET /api/output': () => ({data: '', offset: 0, state: 'running'})});
  await openTerminal({id: 'x1', title: 'T', agent: 'claude', state: 'running'});
  assert.equal(terminalState.terminal.options.screenReaderMode, true);
  assert.equal(terminalState.terminal.options.minimumContrastRatio, 4.5, 'agent colours are lifted to AA contrast');
  assert.equal(terminalState.terminal.options.fontSize, 16);
  // xterm keeps Tab for the agent, so F6 / Shift+F6 leave the terminal without sending anything.
  const keys = terminalState.terminal.keyHandler;
  assert.match(host.$('terminal-help').textContent, /F6 leaves the terminal/, 'the way out is written down');
  const press = (key, shiftKey = false, type = 'keydown') => {
    const event = {key, shiftKey, type, prevented: false, preventDefault() { this.prevented = true; }};
    return [keys(event), event.prevented];
  };
  assert.deepEqual(press('Tab'), [true, false], 'Tab still reaches the agent');
  assert.deepEqual(press('Escape'), [true, false], 'Escape still reaches the agent');
  assert.deepEqual(press('F6'), [false, true]);
  assert.equal(globalThis.document.activeElement, host.$('terminal-input'), 'F6 moves to the message box');
  assert.deepEqual(press('F6', true), [false, true]);
  assert.equal(globalThis.document.activeElement, host.$('close-terminal'), 'Shift+F6 moves back to the header');
  assert.deepEqual(press('F6', false, 'keyup'), [false, false], 'the matching keyup is swallowed too');
  host.$('terminal-input').disabled = true;
  press('F6');
  assert.equal(globalThis.document.activeElement, host.$('close-terminal'), 'a stopped session has no message box: F6 goes to the header');
  host.$('terminal-input').disabled = false;
  const {closeTerminal} = await load('views/terminal.js');
  closeTerminal();

  // Without the theme script the radios are disabled rather than broken.
  setGlobal('AterusTheme', undefined);
  bindSettings();
  assert(radios.every(radio => radio.disabled), 'theme radios disabled without the theme script');

  // ---- Question signals: owner only, per agent, from the host's switches; a failure reverts.
  {
    const {showSignals} = await load('views/settings.js');
    const shared = await load('store.js');
    shared.store.state = {owner: false, agents: [], sessions: []};
    showSignals();
    assert.equal(host.$('signal-settings').hidden, true, 'phones do not see the switches');
    shared.store.state = {owner: true, agents: [], sessions: [], agent_signals: {codex: false, gemini: true, claude: false}};
    showSignals();
    assert.equal(host.$('signal-settings').hidden, false);
    assert.deepEqual(['codex', 'gemini', 'claude'].map(id => host.$('signal-' + id).checked), [false, true, false]);
    host.route({'POST /api/agent-signals': ({body}) => ({codex: body.enabled, gemini: true, claude: false})});
    const codex = host.$('signal-codex');
    codex.checked = true;
    await codex.onchange();
    assert.deepEqual(host.requests('POST /api/agent-signals').at(-1).body, {agent: 'codex', enabled: true});
    assert.equal(shared.store.state.agent_signals.codex, true);
    assert.match(host.$('signals-status').textContent, /Codex: on for sessions you start from now/);
    host.route({'POST /api/agent-signals': () => fail(403, 'Only this computer can do that.', 'OWNER_ONLY')});
    codex.checked = false;
    await codex.onchange();
    assert.equal(codex.checked, true, 'a refused change is undone');
    assert.equal(host.$('signals-error').textContent, 'Only this computer can do that.');
  }

  // ---- Your own relay: owner only, settled by the button rather than by typing, and it is
  // the host's answer — never what was typed — that the field and the stored state keep.
  {
    const {showRelay} = await load('views/settings.js');
    const shared = await load('store.js');
    shared.store.state = {owner: false, agents: [], sessions: []};
    showRelay();
    assert.equal(host.$('relay-settings').hidden, true, 'a phone does not see this');
    shared.store.state = {owner: true, agents: [], sessions: [], relay: 'https://relay.example.workers.dev'};
    showRelay();
    assert.equal(host.$('relay-settings').hidden, false);
    const field = host.$('relay-address');
    assert.equal(field.value, 'https://relay.example.workers.dev', 'the stored address is shown');

    // A half-typed address is not wiped by a redraw landing underneath it.
    field.value = 'https://half-typed';
    field.focus();
    showRelay();
    assert.equal(field.value, 'https://half-typed', 'typing survives a redraw');
    document.activeElement = null;
    showRelay();
    assert.equal(field.value, 'https://relay.example.workers.dev', 'once it is left, it shows the truth again');

    // Saving sends the trimmed address and then displays whatever the host made of it.
    host.route({'POST /api/relay': ({body}) => ({relay: body.relay.toLowerCase().replace(/\/$/, '')})});
    field.value = '  https://Relay.Example.Workers.Dev/  ';
    await host.$('relay-save').onclick();
    assert.deepEqual(host.requests('POST /api/relay').at(-1).body,
      {relay: 'https://Relay.Example.Workers.Dev/'}, 'the address is trimmed, not otherwise touched');
    assert.equal(field.value, 'https://relay.example.workers.dev', 'the field shows what the host stored');
    assert.equal(shared.store.state.relay, 'https://relay.example.workers.dev');
    assert.match(host.$('relay-status').textContent, /once relaying is switched on/,
      'saving an address switches nothing on by itself');
    assert.equal(host.$('relay-error').textContent, '');

    // Clearing it says plainly that nothing has been switched on.
    host.route({'POST /api/relay': () => ({relay: ''})});
    field.value = '';
    await host.$('relay-save').onclick();
    assert.equal(shared.store.state.relay, '');
    assert.match(host.$('relay-status').textContent, /stays off until you turn it on/);

    // A refused address shows the host's own words and stores nothing.
    const refusal = 'That is not a https:// web address.';
    host.route({'POST /api/relay': () => fail(400, refusal, 'RELAY_ADDRESS_INVALID')});
    field.value = 'http://relay.example';
    await host.$('relay-save').onclick();
    assert.equal(host.$('relay-error').textContent, refusal);
    assert.equal(shared.store.state.relay, '', 'a refused address is not stored');
    assert.equal(host.$('relay-status').textContent, '', 'and is not reported as saved');
  }

  // Every settings control sits inside its label, and the label is the whole row: at least
  // 44 px tall and as wide as the card, so a tap anywhere on the row works.
  const fs = require('node:fs');
  const path = require('node:path');
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const settings = html.slice(html.indexOf('id="settings-page"'), html.indexOf('id="welcome-page"'));
  const controls = settings.match(/<(input|select)\b/g) || [];
  assert.ok(controls.length >= 5);
  const labelled = settings.match(/<label\b[^>]*>\s*(?:[^<]*)?<(input|select)\b|<label\b[^>]*>[^<]*<select\b/g) || [];
  assert.equal(labelled.length, controls.length, 'each settings control is inside its label');
  const css = fs.readFileSync(path.join(__dirname, '../public/css/views.css'), 'utf8');
  const rule = css.match(/\.setting label \{([^}]*)\}/)[1];
  assert.match(rule, /min-height: var\(--touch\)/, 'every settings row is a 44 px target');
  assert.match(rule, /width: 100%/, 'the label spans the row');
  assert.match(rule, /cursor: pointer/);

  console.log('PASS: terminal text size 12–16 with desktop/phone defaults, theme radios, live terminal update, question signals, your own relay address saved by the button and never by typing, whole-row 44 px labels (fixtures only)');
})().catch(error => { console.error(error); process.exit(1); });
