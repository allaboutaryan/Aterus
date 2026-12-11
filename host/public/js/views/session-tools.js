// Session page tools for small screens: the terminal key bar and its "⋯" sheet, the session
// menu (Files, Copy text, Handoff, text size, End session), copy mode, pinch-to-resize, the
// growing message box and hardware-keyboard detection. Everything typed or pressed still goes
// through the terminal view's one input queue.
import {$, protect, setText} from '../dom.js';
import {keyLayout} from '../keys.js';
import {FONT_SIZES, markTipSeen, setTerminalFontSize as saveFontSize, terminalFontSize} from '../preferences.js';

const SMALLEST = FONT_SIZES[0];
const LARGEST = FONT_SIZES[FONT_SIZES.length - 1];
const COPY_LINES = 500;
let bar = [];
let tools = null;

const clamp = size => Math.max(SMALLEST, Math.min(LARGEST, size));
const openDialog = dialog => { if (!dialog.open) dialog.showModal(); };

function keyButton(item, onPress) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'key';
  button.textContent = item.label;
  if (item.name !== item.label) button.setAttribute('aria-label', item.name);
  button.onclick = onPress;
  return button;
}

// The bar for this session's agent, and the sheet with the rest of the keys.
export function renderKeys(agent, controls) {
  const layout = keyLayout(agent, controls);
  const press = item => (item.action === 'more'
    ? () => openDialog($('keys-dialog'))
    : protect(() => tools.send(item.send), 'terminal-error'));
  bar = [];
  $('terminal-keys').replaceChildren(...layout.bar.map(row => {
    const line = document.createElement('div');
    line.className = 'key-row';
    line.replaceChildren(...row.map(item => {
      const button = keyButton(item, press(item));
      bar.push(button);
      return button;
    }));
    return line;
  }));
  $('more-keys').replaceChildren(...layout.more.map(item => keyButton(item, protect(async () => {
    $('keys-dialog').close();
    await tools.send(item.send);
  }, 'terminal-error'))));
}

// Leaving a session (or it ending) closes the sheets it opened; copied text leaves the page.
export function closeSheets({all = true} = {}) {
  for (const id of all ? ['session-menu', 'keys-dialog', 'copy-dialog', 'refs-dialog'] : ['session-menu', 'keys-dialog', 'refs-dialog']) {
    if ($(id).open) $(id).close();
  }
  if (all) $('copy-text').value = '';
}

export function setKeysEnabled(enabled) {
  for (const button of bar) button.disabled = !enabled;
  for (const button of $('more-keys').children) button.disabled = !enabled;
}

// The plain text of the last lines in the terminal, with wrapped lines joined back together.
function terminalText(terminal) {
  const buffer = terminal?.buffer?.active;
  if (!buffer) return '';
  const lines = [];
  for (let i = 0; i < buffer.length; i++) {
    const line = buffer.getLine(i);
    if (!line) continue;
    const text = line.translateToString(true);
    if (line.isWrapped && lines.length) lines[lines.length - 1] += text;
    else lines.push(text);
  }
  return lines.slice(-COPY_LINES).join('\n').replace(/\n+$/, '');
}

function currentSize() {
  return tools.view.terminal?.options.fontSize ?? terminalFontSize();
}

function showSize(size) {
  setText($('font-size-value'), size + ' px');
  $('font-smaller').disabled = size <= SMALLEST;
  $('font-larger').disabled = size >= LARGEST;
}

// Apply now; `keep` also remembers it on this device.
function resize(size, keep) {
  const next = clamp(size);
  if (next !== currentSize()) tools.applyFontSize(next);
  if (keep) saveFontSize(next);
  showSize(next);
}

// A keyboard key that did not come from the on-screen keyboard means a hardware keyboard:
// on a touch device the key bar then steps aside. The on-screen keyboard brings it back.
function onScreenKeyboard() {
  const viewport = globalThis.visualViewport;
  if (viewport?.height && globalThis.innerHeight) return globalThis.innerHeight - viewport.height > 150;
  return document.documentElement?.dataset.keyboard === 'open';
}

function watchKeyboards() {
  const root = document.documentElement;
  if (!root) return;
  globalThis.addEventListener?.('keydown', event => {
    if (event.isComposing || !event.key || ['Unidentified', 'Process', 'Dead'].includes(event.key)) return;
    if (!globalThis.matchMedia?.('(pointer: coarse)').matches || onScreenKeyboard()) return;
    root.dataset.hardwareKeyboard = 'on';
  }, true);
  globalThis.visualViewport?.addEventListener('resize', () => {
    if (onScreenKeyboard()) delete root.dataset.hardwareKeyboard;
  });
  // A tap on the message box or the terminal brings up the on-screen keyboard: show the bar,
  // also on browsers that resize the page instead of the visual viewport for the keyboard.
  const tapped = event => { if (event.pointerType === 'touch') delete root.dataset.hardwareKeyboard; };
  $('terminal-input').addEventListener('pointerdown', tapped);
  $('output').addEventListener('pointerdown', tapped);
}

// Up to four lines, then it scrolls (CSS caps the height).
function fitComposer(field) {
  if (!field.style) return;
  field.style.height = 'auto';
  field.style.height = field.scrollHeight + 'px';
}

// After a message is sent and the box emptied, it shrinks back to one line.
export function resetComposer() {
  fitComposer($('terminal-input'));
}

// Put text where the cursor is in the message box (or at the end), with a space before it when
// it would touch a word, and leave the cursor after it. Nothing is sent.
export function insertAtCursor(text) {
  const field = $('terminal-input');
  const value = String(field.value || '');
  const start = Number.isInteger(field.selectionStart) ? Math.min(field.selectionStart, value.length) : value.length;
  const end = Number.isInteger(field.selectionEnd) ? Math.min(Math.max(field.selectionEnd, start), value.length) : start;
  const before = value.slice(0, start);
  const after = value.slice(end).replace(/^ +/, '');
  const lead = before && !/\s$/.test(before) ? ' ' : '';
  field.value = before + lead + text + after;
  const caret = (before + lead + text).length;
  field.selectionStart = field.selectionEnd = caret;
  field.setSelectionRange?.(caret, caret);
  fitComposer(field);
  field.focus();
}

export function bindSessionTools(options) {
  tools = options;
  const {view} = options;
  const menu = $('session-menu');
  const filesShown = () => $('output').classList.contains('hidden');

  $('session-menu-open').onclick = () => {
    setText($('menu-files'), filesShown() ? 'Terminal' : 'Project files');
    setText($('menu-end'), view.selected?.attachment_kind ? 'Detach' : 'End session');
    $('menu-end').hidden = !['running', 'viewing'].includes(view.renderedState);
    // Esc is what interrupts an agent, but only the key bar said so. Stopping is not ending.
    $('menu-stop').hidden = view.renderedState !== 'running';
    showSize(currentSize());
    openDialog(menu);
  };
  $('session-menu-close').onclick = () => menu.close();
  $('menu-files').onclick = protect(async () => {
    menu.close();
    if (filesShown()) options.showTab('output');
    else await options.openFiles();
  }, 'terminal-error');
  $('menu-handoff').onclick = () => { menu.close(); options.openHandoff(); };
  // Interrupt what the agent is doing, without ending the session: the same Esc as the key bar.
  $('menu-stop').onclick = protect(async () => {
    menu.close();
    await tools.send('\x1b');
  }, 'terminal-error');
  $('menu-end').onclick = () => { menu.close(); return $('stop-session').onclick(); };
  $('font-smaller').onclick = () => resize(currentSize() - 1, true);
  $('font-larger').onclick = () => resize(currentSize() + 1, true);

  // Copy text: the last lines as plain, selectable text. Nothing leaves this device.
  $('menu-copy').onclick = () => {
    menu.close();
    $('copy-text').value = terminalText(view.terminal);
    setText($('copy-status'), '');
    openDialog($('copy-dialog'));
  };
  $('copy-all').onclick = async () => {
    const field = $('copy-text');
    try {
      if (!globalThis.navigator?.clipboard?.writeText) throw new Error('no clipboard');
      await globalThis.navigator.clipboard.writeText(field.value);
      setText($('copy-status'), 'Copied.');
    } catch (_) {
      setText($('copy-status'), 'Copying is not available here. Select the text and use Copy.');
      field.focus();
      field.select?.();
    }
  };
  $('copy-close').onclick = () => {
    $('copy-text').value = '';
    $('copy-dialog').close();
  };
  // Esc closes it too.
  $('copy-dialog').addEventListener('close', () => { $('copy-text').value = ''; });
  $('keys-close').onclick = () => $('keys-dialog').close();

  // Pinch on the terminal changes the text size; one finger still scrolls.
  let pinch = null;
  const spread = touches => Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);
  const output = $('output');
  output.addEventListener('touchstart', event => {
    pinch = event.touches.length === 2 ? {distance: spread(event.touches) || 1, size: currentSize()} : null;
  }, {passive: true});
  output.addEventListener('touchmove', event => {
    if (pinch && event.touches.length === 2) resize(Math.round(pinch.size * spread(event.touches) / pinch.distance), false);
  }, {passive: true});
  output.addEventListener('touchend', event => {
    if (pinch && event.touches.length < 2) {
      resize(currentSize(), true);
      pinch = null;
    }
  }, {passive: true});

  // The message box: Enter sends, Shift+Enter adds a line, and it grows to four lines.
  const field = $('terminal-input');
  field.addEventListener('keydown', event => {
    // keyCode 229: Safari's Enter that confirms an input-method word. A held Enter repeats.
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229 || event.repeat) return;
    event.preventDefault();
    options.submit();
  });
  field.addEventListener('input', () => fitComposer(field));

  // The "going back" tip shows once; Help keeps the same advice.
  $('session-note-dismiss').onclick = () => {
    markTipSeen('session-note');
    $('session-note').hidden = true;
    $('session-heading').focus();
  };

  watchKeyboards();
}
