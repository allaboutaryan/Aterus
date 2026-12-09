// Device-local display preferences. Only plain, non-secret values are stored.
const FONT_KEY = 'aterus-terminal-font-size';
export const FONT_SIZES = [12, 13, 14, 15, 16];

function defaultFontSize() {
  return globalThis.matchMedia?.('(max-width: 640px)').matches ? 12 : 13;
}

export function terminalFontSize() {
  let saved = null;
  try { saved = Number(localStorage.getItem(FONT_KEY)); } catch (_) {}
  return FONT_SIZES.includes(saved) ? saved : defaultFontSize();
}

export function setTerminalFontSize(value) {
  const size = Number(value);
  if (!FONT_SIZES.includes(size)) throw new Error('Choose a text size from 12 to 16 px.');
  try { localStorage.setItem(FONT_KEY, String(size)); } catch (_) {}
  return size;
}
