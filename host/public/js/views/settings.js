// Settings page: theme choice, terminal text size and + File @ mentions, all stored on this
// device only.
import {$, protect} from '../dom.js';
import {onRoute} from '../router.js';
import {MENTION_AGENTS} from '../agent-guide.js';
import {refMention, setRefMention, setTerminalFontSize, setTerminalScreenReader, terminalFontSize, terminalScreenReader} from '../preferences.js';
import {setTerminalFontSize as applyTerminalFontSize, setTerminalScreenReader as applyScreenReader} from './terminal.js';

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
  onRoute('settings', () => { size.value = String(terminalFontSize()); });

  const reader = $('terminal-screen-reader');
  reader.checked = terminalScreenReader();
  reader.onchange = () => applyScreenReader(setTerminalScreenReader(reader.checked));

  for (const {id} of MENTION_AGENTS) {
    const box = $('ref-mention-' + id);
    box.checked = refMention(id);
    box.onchange = () => setRefMention(id, box.checked);
  }
}
