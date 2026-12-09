// Terminal view: xterm rendering, ordered input, output polling and session controls.
import {api} from '../api.js';
import {$, option, protect, setText, toast} from '../dom.js';
import {terminalFontSize, terminalScreenReader} from '../preferences.js';
import {currentHash, onEveryRoute, onRoute, reflect, showView} from '../router.js';
import {statusChip} from '../status.js';
import {agentById, store} from '../store.js';

// Mutable view state. `generation` increases whenever the open terminal changes,
// so late responses and queued input for a previous session are discarded.
export const terminalState = {
  selected: null,
  terminal: null,
  offset: 0,
  generation: 0,
  polling: false,
  outputTimer: 0,
  outputRequest: null,
  resizeTimer: 0,
  observer: null,
  lastSnapshot: null,
  inputQueue: Promise.resolve(),
};
const view = terminalState;
// True when this view added the #/sessions/:id history entry, so Back can return to it.
let ownsEntry = false;
// The id of the control that opened the session page; Back returns focus there.
let returnFocusId = null;

const HELP = {
  'terminal-view': 'Read-only Terminal snapshot. Input is unavailable; Detach leaves the original agent running.',
  'opencode-live': 'Live shared OpenCode session. Detach closes this frontend; the original session remains running.',
};
const DEFAULT_HELP = 'Interactive terminal · tap for keyboard input, or use the prompt field. F6 leaves the terminal. Normal agent approvals remain enabled.';

export function promptInput(text) {
  const selected = view.selected;
  if (selected?.agent === 'opencode' && selected.controls?.variant === 'unknown') {
    throw new Error('Use the OpenCode terminal directly for this unrecognized version');
  }
  return text + (selected?.controls?.submit || '\r');
}

export function closeTerminal() {
  clearInterval(view.outputTimer);
  clearTimeout(view.resizeTimer);
  view.generation++;
  view.outputRequest?.abort();
  view.outputRequest = null;
  view.polling = false;
  view.selected = null;
  view.observer?.disconnect();
  view.observer = null;
  view.terminal?.dispose();
  view.terminal = null;
  if ($('end-dialog').open) $('end-dialog').close();
}

// Open a session from inside the app (card, New session, Attach, Handoff): show its page,
// record it in history and move focus to its heading.
export async function showSession(session) {
  const hash = '#/sessions/' + session.id;
  if (view.selected) {
    // Switching in place (Handoff): replace, so Sessions stays one Back away.
    reflect(hash, {replace: true});
  } else {
    returnFocusId = globalThis.document?.activeElement?.id || '';
    ownsEntry = currentHash() !== hash;
    reflect(hash);
  }
  placeNotices(true);
  $('session-heading').textContent = session.title;
  document.title = session.title + ' · Aterus';
  showView('session');
  $('session-heading').focus();
  try {
    await openTerminal(session);
  } catch (error) {
    if (!view.selected) leaveSession();
    throw error;
  }
}

// The notices ride along with the phone session overlay, which covers main.
function placeNotices(onSession) {
  $(onSession ? 'session-page' : 'main').prepend($('app-notices'));
}

// Focus the opener if it is still there and visible, else New session, else the page heading.
function restoreFocus() {
  if (returnFocusId === null) return false;
  const id = returnFocusId;
  returnFocusId = null;
  const shown = node => node && !node.disabled && (typeof node.getClientRects !== 'function' || node.getClientRects().length > 0);
  const target = [id && document.getElementById(id), $('new-session'), $('sessions-title')].find(shown);
  target?.focus();
  return !!target;
}

// Back: close the page only. The agent keeps running; nothing is sent to the host.
function leaveSession() {
  if (view.selected) closeTerminal();
  if (!currentHash().startsWith('#/sessions/')) return;
  if (ownsEntry && typeof history !== 'undefined') {
    ownsEntry = false;
    history.back();  // the router renders #/sessions, then restores focus
    return;
  }
  reflect('#/sessions', {replace: true});
  placeNotices(false);
  showView('sessions');
  if (returnFocusId === null) returnFocusId = '';  // a deep link has no opener: use the fallbacks
  restoreFocus();
}

export function setTerminalScreenReader(on) {
  if (view.terminal) view.terminal.options.screenReaderMode = on;
}

export function setTerminalFontSize(size) {
  if (!view.terminal) return;
  view.terminal.options.fontSize = size;
  requestAnimationFrame(fitTerminal);
}

function fitTerminal() {
  const {terminal, selected} = view;
  if (!terminal || !selected || $('output').classList.contains('hidden')) return;
  const screen = terminal.element?.querySelector('.xterm-screen');
  if (!screen || !screen.clientWidth || !screen.clientHeight) return;
  const container = $('output');
  const css = getComputedStyle(container);
  const width = container.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight) - 16;
  const height = container.clientHeight - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom);
  const cols = Math.max(30, Math.min(300, Math.floor(width / (screen.clientWidth / terminal.cols))));
  const rows = Math.max(10, Math.min(150, Math.floor(height / (screen.clientHeight / terminal.rows))));
  if (cols !== terminal.cols || rows !== terminal.rows) terminal.resize(cols, rows);
  const sid = selected.id;
  clearTimeout(view.resizeTimer);
  view.resizeTimer = setTimeout(() => {
    if (view.selected?.id === sid && view.selected.state === 'running') {
      api('/api/resize', {id: sid, cols, rows}).catch(error => { $('terminal-error').textContent = error.message; });
    }
  }, 150);
}

function decode(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// Runs on every poll; only a changed state touches the page, so nothing is re-announced.
function renderState(state, terminal) {
  if (view.renderedState === state) return;
  const previous = view.renderedState;
  view.renderedState = state;
  const running = state === 'running';
  $('terminal-status').replaceChildren(statusChip(state));
  $('terminal-input').disabled = !running;
  $('send-input').disabled = !running;
  $('stop-session').disabled = !['running', 'viewing'].includes(state);
  document.querySelectorAll('[data-key]').forEach(button => { button.disabled = !running; });
  terminal.options.disableStdin = !running;
  // End session becomes disabled once the session stops; do not leave focus on it.
  if (previous && document.activeElement === $('stop-session') && $('stop-session').disabled) $('close-terminal').focus();
}

// Fetch output after the last consumed offset. The offset only advances once
// xterm has consumed the bytes, so a reconnect never skips or repeats output.
export async function pollOutput() {
  if (!view.selected || view.polling) return;
  view.polling = true;
  const sid = view.selected.id;
  const current = view.generation;
  const terminal = view.terminal;
  const controller = new AbortController();
  view.outputRequest = controller;
  try {
    const result = await api('/api/output?id=' + encodeURIComponent(sid) + '&offset=' + view.offset, undefined,
      {signal: controller.signal, fallback: 'Output disconnected'});
    if (view.generation !== current || view.selected?.id !== sid) return;
    const bytes = decode(result.data);
    if (result.snapshot && view.lastSnapshot !== result.revision) {
      terminal.reset();
      view.lastSnapshot = result.revision;
    }
    if (bytes.length && (!result.snapshot || terminal._aterusSnapshot !== result.revision)) {
      await new Promise(resolve => terminal.write(bytes, resolve));
      if (result.snapshot) terminal._aterusSnapshot = result.revision;
    }
    if (view.generation !== current) return;
    view.offset = result.offset;
    view.selected.state = result.state;
    setText($('terminal-error'), result.hint || '');
    renderState(result.state, terminal);
  } catch (error) {
    if (error.name !== 'AbortError' && view.generation === current) {
      setText($('terminal-error'), error.message + ' · reconnecting…');
    }
  } finally {
    if (view.generation === current) {
      view.polling = false;
      view.outputRequest = null;
    }
  }
}

export function showTab(tab) {
  $('output').classList.toggle('hidden', tab !== 'output');
  $('file-list').classList.toggle('hidden', tab !== 'files');
  $('file-tools').classList.toggle('hidden', tab !== 'files');
  $('show-output').classList.toggle('active', tab === 'output');
  $('show-files').classList.toggle('active', tab === 'files');
  $('show-output').setAttribute('aria-pressed', String(tab === 'output'));
  $('show-files').setAttribute('aria-pressed', String(tab === 'files'));
  if (tab === 'output') requestAnimationFrame(fitTerminal);
}

export async function openTerminal(session) {
  closeTerminal();
  view.selected = {...session};
  view.offset = 0;
  view.lastSnapshot = null;
  const current = view.generation;
  const controls = await api('/api/agent-controls?agent=' + encodeURIComponent(session.agent));
  if (view.generation !== current || view.selected?.id !== session.id) return;
  view.selected.controls = controls;
  $('opencode-keys').classList.toggle('hidden', controls.variant !== 'legacy-go');
  $('terminal-help').textContent = HELP[session.attachment_kind] || controls.notice || DEFAULT_HELP;
  $('stop-session').textContent = session.attachment_kind ? 'Detach' : 'End session';
  $('output').replaceChildren();
  $('terminal-error').textContent = '';
  $('session-heading').textContent = session.title;
  $('terminal-agent').textContent = agentById(session.agent).name.toUpperCase();
  view.renderedState = null;
  showTab('output');
  if (typeof globalThis.Terminal === 'undefined') throw new Error('Terminal library could not load. Reload the app.');
  const terminal = new globalThis.Terminal({
    cols: 100, rows: 30, scrollback: 10000, fontSize: terminalFontSize(), screenReaderMode: terminalScreenReader(), minimumContrastRatio: 4.5, fontFamily: 'Menlo, monospace', lineHeight: 1.2,
    convertEol: false, disableStdin: session.state !== 'running',
    theme: {background: '#111b16', foreground: '#cfd9bf', cursor: '#d7f477'},
  });
  view.terminal = terminal;
  renderState(session.state, terminal);
  terminal.open($('output'));
  // xterm keeps Tab for the agent, so F6 / Shift+F6 are the way out of the terminal.
  terminal.attachCustomKeyEventHandler(event => {
    if (event.key !== 'F6') return true;
    if (event.type === 'keydown') {
      event.preventDefault();
      const input = $('terminal-input');
      (event.shiftKey || input.disabled ? $('close-terminal') : input).focus();
    }
    return false;
  });
  terminal.onData(text => send(text).catch(error => { $('terminal-error').textContent = error.message; }));
  view.observer = new ResizeObserver(fitTerminal);
  view.observer.observe($('output'));
  fitTerminal();
  await pollOutput();
  view.outputTimer = setInterval(pollOutput, 500);
}

// Input is delivered strictly in order, and only to the session it was typed into.
export function send(text) {
  const sid = view.selected?.id;
  const current = view.generation;
  if (!sid || view.selected.state !== 'running') return Promise.reject(new Error('This terminal is no longer running'));
  const task = view.inputQueue.catch(() => {}).then(() => {
    if (view.generation !== current || view.selected?.id !== sid) throw new Error('Terminal changed; input discarded');
    return api('/api/input', {id: sid, text});
  });
  view.inputQueue = task;
  return task;
}

function openHandoff() {
  const installed = store.state.agents.filter(agent => agent.installed);
  $('handoff-agent').replaceChildren(...installed.map(agent => option(agent.name, agent.id)));
  $('handoff-error').textContent = '';
  $('handoff-context').value = '';
  $('handoff-dialog').showModal();
}

export function bindTerminal({refresh, loadFiles}) {
  $('close-terminal').onclick = leaveSession;
  // Deep links and Back/Forward: #/sessions/:id opens that session; any other route closes
  // the page. Neither ever stops the agent.
  onRoute('session', protect(async ({id}) => {
    if (view.selected?.id === id) return;
    ownsEntry = false;
    const session = store.state?.sessions.find(item => item.id === id);
    if (session) {
      $('session-heading').textContent = session.title;
      document.title = session.title + ' · Aterus';
    }
    if (!session) {
      closeTerminal();
      reflect('#/sessions', {replace: true});
      placeNotices(false);
      showView('sessions');
      throw new Error('That session is no longer available.');
    }
    await openTerminal(session);
  }));
  // Leaving the session page closes it. Back to Sessions returns focus to the opener.
  onEveryRoute(route => {
    placeNotices(route.name === 'session');
    if (route.name === 'session') return false;
    if (view.selected) closeTerminal();
    if (route.name === 'sessions') return restoreFocus();
    returnFocusId = null;
    return false;
  });
  $('input-form').onsubmit = protect(async event => {
    event.preventDefault();
    const field = $('terminal-input');
    await send(promptInput(field.value));
    field.value = '';
  }, 'terminal-error');
  document.querySelectorAll('[data-key]').forEach(button => {
    button.onclick = protect(() => send(JSON.parse('"' + button.dataset.key + '"')), 'terminal-error');
  });
  // Detach leaves the original agent running, so it acts at once. End session asks first.
  let ending = null;
  const stop = async id => {
    await api('/api/stop', {id});
    toast(view.selected?.attachment_kind ? 'Detaching…' : 'Ending session…');
  };
  $('stop-session').onclick = protect(async () => {
    if (!view.selected) return;
    if (view.selected.attachment_kind) return stop(view.selected.id);
    ending = view.selected.id;
    $('end-dialog').showModal();
  }, 'terminal-error');
  $('end-cancel').onclick = () => { ending = null; $('end-dialog').close(); };
  $('end-confirm').onclick = protect(async () => {
    const id = ending;
    ending = null;
    $('end-dialog').close();
    if (id && view.selected?.id === id) await stop(id);
  }, 'terminal-error');
  $('show-output').onclick = () => showTab('output');
  $('show-files').onclick = protect(loadFiles, 'terminal-error');

  $('handoff-open').onclick = openHandoff;
  $('handoff-close').onclick = () => $('handoff-dialog').close();
  $('handoff-form').onsubmit = protect(async event => {
    event.preventDefault();
    const sid = view.selected?.id;
    if (!sid) throw new Error('Open a source session first');
    $('handoff-submit').disabled = true;
    try {
      const session = await api('/api/handoff', {id: sid, agent: $('handoff-agent').value, context: $('handoff-context').value});
      $('handoff-dialog').close();
      await refresh();
      await showSession(session);
      $('terminal-input').value = session.handoff_prompt || '';
      toast('Review the handoff prompt and send when the target agent is ready.');
    } finally {
      $('handoff-submit').disabled = false;
    }
  }, 'handoff-error');
}
