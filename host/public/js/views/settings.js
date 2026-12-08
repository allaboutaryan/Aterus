// Settings page: theme choice and terminal text size, both stored on this device only.
import {$, protect} from '../dom.js';
import {setTerminalFontSize, terminalFontSize} from '../preferences.js';
import {terminalState} from './terminal.js';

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
    const value = setTerminalFontSize(size.value);
    if (terminalState.terminal) terminalState.terminal.options.fontSize = value;
  });
}
