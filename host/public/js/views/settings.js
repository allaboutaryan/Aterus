// Settings page: theme choice, terminal text size and + File @ mentions, all stored on this
// device only.
import {api} from '../api.js';
import {$, protect, setText} from '../dom.js';
import {onRoute} from '../router.js';
import {store} from '../store.js';
import {MENTION_AGENTS} from '../agent-guide.js';
import {refMention, setRefMention, setTerminalFontSize, setTerminalScreenReader, terminalFontSize, terminalScreenReader} from '../preferences.js';
import {showPush} from './push.js';
import {setTerminalFontSize as applyTerminalFontSize, setTerminalScreenReader as applyScreenReader} from './terminal.js';

// Question signals: the owner turns them on per agent; the host passes a flag or a setting to
// sessions started afterwards, never editing the agent's own files.
const SIGNALS = [['codex', 'Codex'], ['gemini', 'Gemini CLI'], ['claude', 'Claude Code']];

// The relay this computer would use. Owner only: a phone has no business seeing it, and
// nothing here connects to anything — it is an address, saved for later.
export function showRelay() {
  const owner = !!store.state?.owner;
  $('relay-settings').hidden = !owner;
  if (!owner) return;
  const field = $('relay-address');
  // Never overwrite an address being typed; the Save button is what settles it.
  if (globalThis.document?.activeElement !== field) field.value = store.state.relay || '';
}

function bindRelay() {
  const field = $('relay-address'), save = $('relay-save');
  save.onclick = protect(async () => {
    setText($('relay-error'), '');
    setText($('relay-status'), '');
    const result = await api('/api/relay', {relay: field.value.trim()});
    if (store.state) store.state.relay = result.relay;
    field.value = result.relay;
    setText($('relay-status'), result.relay
      ? 'Saved. Your phone will use this once relaying is switched on.'
      : 'Cleared. Phone access goes through a tunnel, and stays off until you turn it on.');
  }, 'relay-error');
}

export function showSignals() {
  const owner = !!store.state?.owner;
  $('signal-settings').hidden = !owner;
  if (!owner) return;
  const current = store.state.agent_signals || {};
  for (const [id] of SIGNALS) $('signal-' + id).checked = !!current[id];
}

function bindSignals() {
  for (const [id, name] of SIGNALS) {
    const box = $('signal-' + id);
    box.onchange = async () => {
      const enabled = !!box.checked;
      setText($('signals-error'), '');
      try {
        const result = await api('/api/agent-signals', {agent: id, enabled});
        if (store.state) store.state.agent_signals = result;
        setText($('signals-status'), name + ': ' + (enabled ? 'on' : 'off') + ' for sessions you start from now.');
      } catch (error) {
        box.checked = !enabled;
        setText($('signals-error'), error.message);
      }
    };
  }
}

export function bindSettings() {
  const theme = globalThis.AterusTheme;
  const radios = [...document.querySelectorAll('input[name="theme"]')];
  const current = theme?.preference() || 'system';
  for (const radio of radios) {
    radio.checked = radio.value === current;
    radio.disabled = !theme;
    radio.onchange = () => { if (radio.checked) theme.set(radio.value); };
  }

  const size = $('terminal-font-size');
  size.value = String(terminalFontSize());
  size.onchange = protect(() => {
    applyTerminalFontSize(setTerminalFontSize(size.value));
  });
  // A− / A+ and pinch in a session change it too: show the current size each time.
  bindRelay();
  onRoute('settings', () => {
    size.value = String(terminalFontSize());
    showSignals();
    showRelay();
    showPush();
  });
  bindSignals();

  const reader = $('terminal-screen-reader');
  reader.checked = terminalScreenReader();
  reader.onchange = () => applyScreenReader(setTerminalScreenReader(reader.checked));

  for (const {id} of MENTION_AGENTS) {
    const box = $('ref-mention-' + id);
    box.checked = refMention(id);
    box.onchange = () => setRefMention(id, box.checked);
  }
}
