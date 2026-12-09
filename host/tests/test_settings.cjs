// Settings page: theme choice and terminal text size. Fixtures only.
const assert = require('node:assert/strict');
const {Element, createHost, load} = require('./fixtures/dom.cjs');

function setGlobal(name, value) {
  Object.defineProperty(globalThis, name, {value, configurable: true, writable: true});
}

function storage(initial = {}) {
  const data = {...initial};
  return {data, getItem: key => (key in data ? data[key] : null), setItem: (key, value) => { data[key] = String(value); }};
}

const phone = matches => () => ({matches});

(async () => {
  const preferences = await load('preferences.js');

  // ---- Terminal text size: 12–16 only, default 13 on desktop and 12 on phones.
  setGlobal('matchMedia', phone(false));
  setGlobal('localStorage', storage());
  assert.equal(preferences.terminalFontSize(), 13, 'desktop default');
  setGlobal('matchMedia', phone(true));
  assert.equal(preferences.terminalFontSize(), 12, 'phone default');
  // Only an exact integer string from 12 to 16 counts; Number() would accept the rest.
  for (const bad of ['11', '17', '13.5', 'big', '', '13.0', '1.3e1', '0xD', ' 14', '014', '+15']) {
    setGlobal('localStorage', storage({'aterus-terminal-font-size': bad}));
    assert.equal(preferences.terminalFontSize(), 12, 'invalid stored size ignored: ' + bad);
    assert.throws(() => preferences.setTerminalFontSize(bad), /12 to 16/);
  }
  const store = storage();
  setGlobal('localStorage', store);
  assert.equal(preferences.setTerminalFontSize('15'), 15);
  assert.deepEqual(store.data, {'aterus-terminal-font-size': '15'}, 'only the size is stored');
  assert.equal(preferences.terminalFontSize(), 15);
  setGlobal('localStorage', {getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }});
  assert.equal(preferences.terminalFontSize(), 12, 'storage failures fall back to the default');
  assert.equal(preferences.setTerminalFontSize(14), 14, 'storage failures do not break the setting');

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

  // Without the theme script the radios are disabled rather than broken.
  setGlobal('AterusTheme', undefined);
  bindSettings();
  assert(radios.every(radio => radio.disabled), 'theme radios disabled without the theme script');

  console.log('PASS: terminal text size 12–16 with desktop/phone defaults, theme radios, live terminal update (fixtures only)');
})().catch(error => { console.error(error); process.exit(1); });
