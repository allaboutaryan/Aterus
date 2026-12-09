// Device-local display preferences. Only plain, non-secret values are stored.
const FONT_KEY = 'aterus-terminal-font-size';
export const FONT_SIZES = [12, 13, 14, 15, 16];

function defaultFontSize() {
  return globalThis.matchMedia?.('(max-width: 640px)').matches ? 12 : 13;
}

// Only "12" … "16" exactly: no decimals, exponents, hex, signs, padding or spaces.
function parseSize(value) {
  const text = String(value);
  return /^1[2-6]$/.test(text) ? Number(text) : null;
}

export function terminalFontSize() {
  let saved = null;
  try { saved = parseSize(localStorage.getItem(FONT_KEY)); } catch (_) {}
  return saved ?? defaultFontSize();
}

export function setTerminalFontSize(value) {
  const size = parseSize(value);
  if (size === null) throw new Error('Choose a text size from 12 to 16 px.');
  try { localStorage.setItem(FONT_KEY, String(size)); } catch (_) {}
  return size;
}
