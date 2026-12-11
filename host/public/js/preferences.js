// Device-local display preferences. Only plain, non-secret values are stored.
const FONT_KEY = 'aterus-terminal-font-size';
const READER_KEY = 'aterus-terminal-screen-reader';
export const FONT_SIZES = [12, 13, 14, 15, 16];

// Every screen starts at 13px. A phone started at 12px, which broke long agent lines mid-word
// at 390px; A− / A+ and pinch still reach every size from 12 to 16.
const DEFAULT_SIZE = 13;

// Only "12" … "16" exactly: no decimals, exponents, hex, signs, padding or spaces.
function parseSize(value) {
  const text = String(value);
  return /^1[2-6]$/.test(text) ? Number(text) : null;
}

export function terminalFontSize() {
  let saved = null;
  try { saved = parseSize(localStorage.getItem(FONT_KEY)); } catch (_) {}
  return saved ?? DEFAULT_SIZE;
}

export function setTerminalFontSize(value) {
  const size = parseSize(value);
  if (size === null) throw new Error('Choose a text size from 12 to 16 px.');
  try { localStorage.setItem(FONT_KEY, String(size)); } catch (_) {}
  return size;
}

// Screen reader mode makes xterm keep an accessible text copy of the terminal. Off by default.
export function terminalScreenReader() {
  try { return localStorage.getItem(READER_KEY) === 'on'; } catch (_) { return false; }
}

export function setTerminalScreenReader(on) {
  try { localStorage.setItem(READER_KEY, on ? 'on' : 'off'); } catch (_) {}
  return !!on;
}

// A half-typed message, kept only while this browser tab lives, so leaving a session and coming
// back does not lose it. It is the user's own words, not a preference: sessionStorage, never
// localStorage, and it never leaves the device.
const DRAFT_PREFIX = 'aterus-draft-';
const DRAFT_LIMIT = 4000;

export function draftFor(id) {
  try { return globalThis.sessionStorage?.getItem(DRAFT_PREFIX + id) || ''; } catch (_) { return ''; }
}

export function saveDraft(id, text) {
  if (!id) return;
  try {
    if (text) globalThis.sessionStorage?.setItem(DRAFT_PREFIX + id, String(text).slice(0, DRAFT_LIMIT));
    else globalThis.sessionStorage?.removeItem(DRAFT_PREFIX + id);
  } catch (_) {}
}

// One-time tips: once dismissed on this device, they stay away. Help keeps the same advice.
const TIP_PREFIX = 'aterus-tip-';

export function tipSeen(name) {
  try { return localStorage.getItem(TIP_PREFIX + name) === 'seen'; } catch (_) { return false; }
}

export function markTipSeen(name) {
  try { localStorage.setItem(TIP_PREFIX + name, 'seen'); } catch (_) {}
}

// Where each project was last used on this device: the agent, and the folder inside the project
// the folder picker showed. New session opens there, so a phone does not browse to the same
// place every time. Never a path: a typed path is not kept, and a stored folder is used only if
// it still looks like a relative name inside the project (the host checks it again anyway).
const PLACE_PREFIX = 'aterus-place-';
const FOLDER_LIMIT = 200;
const AGENT_ID = /^[a-z][a-z0-9-]{0,31}$/;

const relativeFolder = folder => typeof folder === 'string' && folder.length <= FOLDER_LIMIT
  && !folder.startsWith('/') && !folder.split('/').includes('..');

export function lastPlace(project) {
  const empty = {agent: '', folder: ''};
  if (!project) return empty;
  try {
    const kept = JSON.parse(localStorage.getItem(PLACE_PREFIX + project) || '{}');
    return {
      agent: AGENT_ID.test(kept.agent || '') ? kept.agent : '',
      folder: relativeFolder(kept.folder) ? kept.folder : '',
    };
  } catch (_) {
    return empty;
  }
}

export function rememberPlace(project, {agent, folder}) {
  if (!project) return;
  const place = {agent: AGENT_ID.test(agent || '') ? agent : '', folder: relativeFolder(folder) ? folder : ''};
  try { localStorage.setItem(PLACE_PREFIX + project, JSON.stringify(place)); } catch (_) {}
}

// + File: whether to insert an @ mention for an agent (it reads the file into the agent's
// conversation). Stored per agent as a yes or no only; off unless chosen in Settings.
const REF_PREFIX = 'aterus.refMode.';

export function refMention(agent) {
  try { return localStorage.getItem(REF_PREFIX + agent) === 'on'; } catch (_) { return false; }
}

export function setRefMention(agent, on) {
  try {
    if (on) localStorage.setItem(REF_PREFIX + agent, 'on');
    else localStorage.removeItem(REF_PREFIX + agent);
  } catch (_) {}
  return !!on;
}
