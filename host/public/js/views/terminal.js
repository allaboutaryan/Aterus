// Terminal view: xterm rendering, ordered input, live output and session controls.
// Output streams over Server-Sent Events; polling is the fallback.
import {api} from '../api.js';
import {pageTitle} from '../attention.js';
import {checkNow, connectionTrouble, onReconnect, retryDelay} from '../connection.js';
import {$, clearToast, element, leaveSheetEntries, openSheet, option, protect, setText, toast} from '../dom.js';
import {sessionProblem} from '../problems.js';
import {draftFor, saveDraft, terminalFontSize, terminalScreenReader, tipSeen} from '../preferences.js';
import {currentHash, onEveryRoute, onRoute, reflect, showView} from '../router.js';
import {statusChip} from '../status.js';
import {agentById, store} from '../store.js';
import {bindContext, contextForHandoff, handoffDone, handoffNotice, hasContext, openContext, renderContextStatus} from './context.js';
import {bindSessionActions} from './session-actions.js';
import {answerOptions} from '../keys.js';
import {bindSessionTools, closeSheets, renderKeys, resetComposer, setKeysEnabled} from './session-tools.js';
import {projectPlace} from './projects.js';
import {refresh} from './workspace.js';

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
  source: null,          // the live output EventSource, while streaming
  streamTimer: 0,        // the 20 s first-event check, or the reconnect backoff
  streamFailures: 0,     // drops in a row with the host reachable; 3 means poll instead
  streamWaiting: false,  // dropped while the host was unreachable; resume on reconnect
  writes: Promise.resolve(),  // stream writes, applied strictly in order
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
// The sign-in session started from a session's "Sign in" hint, and the session that needed it:
// {id, from: {id, title}}. Kept in memory only, so a reload simply forgets the way back.
let signIn = null;
const ENDED = {
  stopped: 'This session has ended.',
  exited: 'This session has finished.',
  failed: 'This session stopped with an error.',
  interrupted: 'This session was interrupted when Aterus closed.',
  detached: 'Detached. The original session keeps running on your computer.',
};

const HELP = {
  'terminal-view': 'Read-only Terminal snapshot. Input is unavailable; Detach leaves the original agent running.',
  'opencode-live': 'Live shared OpenCode session. Detach closes this frontend; the original session remains running.',
};
// No event at all (not even a ping) this long after opening: something buffers the stream.
// The host sends "retry:" and then a state event straight away, so on any connection that
// passes a stream through, the first event lands in milliseconds. This used to be 20 s, which
// is what a phone behind a buffering proxy sat through, looking at an empty terminal, before
// anything was drawn.
const FIRST_EVENT_MS = 3_000;
const STREAM_DROPS = 3;
// A stream counts as healthy once it delivered output or stayed open this long.
const HEALTHY_MS = 30_000;
const STREAM_NOTICE = 'Live output paused · reconnecting…';

const DEFAULT_HELP = 'Interactive terminal · tap for keyboard input, or use the prompt field. F6 leaves the terminal. Normal agent approvals remain enabled.';

// /api/state says which kind of live output this connection can carry. Over a Cloudflare Quick
// Tunnel a Server-Sent Events response is held until it closes, so the page polls instead of
// opening a stream and waiting FIRST_EVENT_MS to find that out again on every open.
const buffered = () => store.state?.live_output === 'poll';

export function promptInput(text) {
  const selected = view.selected;
  if (selected?.agent === 'opencode' && selected.controls?.variant === 'unknown') {
    throw new Error('Use the OpenCode terminal directly for this unrecognized version');
  }
  const submit = selected?.controls?.submit || '\r';
  text = text.replace(/[\r\n]+$/, '');  // a trailing line break only ends the message
  if (!/[\r\n]/.test(text)) return text + submit;
  // Several lines: a bracketed paste when the agent asked for one (escape characters removed,
  // so the text cannot end the paste early), otherwise joined with spaces.
  if (view.terminal?.modes?.bracketedPasteMode) {
    return '\x1b[200~' + text.replace(/\r\n?/g, '\n').replace(/\x1b/g, '') + '\x1b[201~' + submit;
  }
  return text.replace(/\s*[\r\n]+\s*/g, ' ').trim() + submit;
}

export function closeTerminal() {
  stopStream();
  view.streamFailures = 0;
  view.writes = Promise.resolve();
  clearInterval(view.outputTimer);
  clearTimeout(view.resizeTimer);
  view.generation++;
  view.outputRequest?.abort();
  view.outputRequest = null;
  view.polling = false;
  view.selected = null;
  clearProblem();
  view.observer?.disconnect();
  view.observer = null;
  view.terminal?.dispose();
  view.terminal = null;
  renderAnswers('');
  if ($('end-dialog').open) $('end-dialog').close();
  if ($('handoff-dialog').open) $('handoff-dialog').close();
  closeSheets();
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
  pageTitle(session.title + ' · Aterus');
  showView('session');
  $('session-heading').focus();
  try {
    await openTerminal(session);
    // A session that is waiting puts its answer under the reader's thumb; every other session
    // leaves focus on the heading, where it has always been.
    if (session.attention) focusAnswers();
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

// The host's one answer for "I have no such session", given alike for an id it does not know
// and for one that belongs to another workspace (routes.py: SESSION_NOT_FOUND). It is the only
// answer that proves a session is gone. Anything else -- no answer at all, a timeout, a 5xx --
// says only that we could not ask.
const sessionGone = error => error.status === 400 && error.code === 'SESSION_NOT_FOUND';

// The session whose lookup got no answer, while its page waits: asked for again by Try again
// and as soon as the connection comes back.
let waitingFor = null;

function clearWaiting() {
  waitingFor = null;
  $('session-waiting').hidden = true;
}

// We asked for the session and got no answer, so we do not know whether it is there. Hold this
// page rather than send the reader back to the list, and say which of the two it is. Nothing
// here reaches the agent: it goes on running on the computer either way.
function waitForSession(id, error) {
  waitingFor = id;
  placeNotices(true);
  $('session-heading').textContent = 'Session';
  pageTitle('Session · Aterus');
  showView('session');
  $('terminal-status').replaceChildren();
  $('terminal-error').textContent = '';
  for (const hide of ['session-note', 'session-ended', 'session-problem', 'session-context',
    'input-form', 'terminal-keys', 'terminal-help', 'stop-session']) $(hide).hidden = true;
  const text = error.message + ' The session is untouched; Aterus keeps trying.';
  setText($('session-waiting-text'), text);
  setText($('session-announce'), text);
  $('session-waiting').hidden = false;
  connectionTrouble();
}

// Open the session an address names. The live ones are in the state; anything older or
// archived is asked for by id.
async function openById(id) {
  let session = store.state?.sessions.find(item => item.id === id);
  if (!session) {
    let trouble = null;
    session = await api('/api/session?id=' + encodeURIComponent(id)).catch(error => {
      trouble = error;
      return null;
    });
    if (view.selected?.id === id || currentHash() !== '#/sessions/' + id) return;
    if (trouble && !sessionGone(trouble)) return waitForSession(id, trouble);
  }
  clearWaiting();
  if (!session) {
    closeTerminal();
    reflect('#/sessions', {replace: true});
    placeNotices(false);
    showView('sessions');
    // After the lookup above, the router has already focused the hidden session heading.
    $('sessions-title').focus();
    throw new Error('That session is no longer available.');
  }
  $('session-heading').textContent = session.title;
  pageTitle(session.title + ' · Aterus');
  await openTerminal(session);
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
  $('ref-open').disabled = !running;
  $('stop-session').disabled = !['running', 'viewing'].includes(state);
  setKeysEnabled(running);
  terminal.options.disableStdin = !running;
  // Once it has ended, the composer, keys and running-only notes give way to the next steps.
  const ended = !['running', 'viewing', 'stopping'].includes(state);
  const ENDING = ['input-form', 'terminal-input', 'send-input', 'terminal-keys', 'stop-session'];
  const active = document.activeElement;
  const lost = ended && !!active && ENDING.some(id => $(id) === active || $(id).contains?.(active));
  for (const id of ['input-form', 'terminal-keys', 'terminal-help', 'stop-session']) $(id).hidden = ended;
  $('ended-archive').hidden = !ended;
  $('session-note').hidden = ended || tipSeen('session-note');
  $('session-ended').hidden = !ended;
  // Announced once, as it happens; a session that had already ended says so on the page.
  if (ended && previous) setText($('session-announce'), ENDED[state] || 'This session is no longer running.');
  if (ended) {
    closeSheets({all: false});  // their keys and End session no longer apply
    renderEnded(state);
    for (const text of ['Ending session…', 'Detaching…']) clearToast(text);
    // Focus was on a control that just went away: move it to the first next step.
    if (lost) ['ended-return', 'ended-again', 'ended-back'].map(id => $(id)).find(button => !button.hidden)?.focus();
  }
  // End session becomes disabled once the session stops; do not leave focus on it.
  if (previous && document.activeElement === $('stop-session') && $('stop-session').disabled) $('close-terminal').focus();
}

function renderEnded(state) {
  const session = view.selected;
  setText($('session-ended-text'), ENDED[state] || 'This session is no longer running.');
  const from = signIn?.id === session.id ? signIn.from : null;
  const back = $('ended-return');
  back.hidden = !from;
  if (from) {
    back.textContent = 'Back to “' + from.title + '”';
    back.onclick = protect(async () => {
      const original = store.state?.sessions?.find(item => item.id === from.id);
      if (!original) throw new Error('That session is no longer listed.');
      signIn = null;
      await showSession(original);
    }, 'terminal-error');
  }
  const again = $('ended-again');
  // A live view's original is still running, and after a sign-in the next step is going back.
  // A sign-in session (also one reopened later) is not one to start again as an ordinary session.
  again.hidden = !!session.attachment_kind || !!from || session.kind === 'login';
  again.onclick = protect(async () => {
    again.disabled = true;
    try {
      // The same place: the project and folder (phones never get the path), else the path.
      const where = session.workspace ? {workspace: session.workspace, folder: session.folder || ''} : {cwd: session.cwd};
      const next = await api('/api/sessions', {agent: session.agent, ...where, model: session.model || '', title: session.title});
      await refresh();
      await showSession(next);
    } finally {
      again.disabled = false;
    }
  }, 'terminal-error');
}

// Fetch output after the last consumed offset. The offset only advances once
// xterm has consumed the bytes, so a reconnect never skips or repeats output.
export async function pollOutput() {
  // Hidden: no output requests; the next tick after the app shows again catches up.
  if (globalThis.document?.hidden === true) return;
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
    renderProblem(result.problem || '');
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

// The session's problem notice (a code the host matched in the agent's own output). Fixed
// text only, and the DOM changes only when the code does, so the live region speaks once.
let problemShown = null;  // null: nothing drawn yet, so the first call always draws
function renderProblem(code) {
  if (code === problemShown) return;
  problemShown = code;
  const agent = view.selected && (agentById(view.selected.agent) || {id: view.selected.agent, name: view.selected.agent});
  const problem = code && agent ? sessionProblem(code, agent) : null;
  const action = $('session-problem-action');
  setText($('session-problem-text'), problem ? problem.text : '');
  // The box is hidden while empty, so a region outside it speaks the change.
  setText($('session-problem-announce'), problem ? problem.text : '');
  $('session-problem').hidden = !problem;
  action.hidden = !problem?.action;
  if (!problem?.action) { action.onclick = null; return; }
  const {kind} = problem.action;
  action.textContent = problem.action.label;
  action.onclick = protect(async () => {
    const current = view.generation;
    const from = {id: view.selected.id, title: view.selected.title};
    action.disabled = true;
    try {
      const session = await api('/api/sessions', {agent: agent.id, ...projectPlace(), title: agent.name + ' sign-in', kind});
      signIn = {id: session.id, from};
      await refresh();
      // Moved on meanwhile: the sign-in session is on the Sessions page; do not pull them into it.
      if (view.generation === current) await showSession(session);
    } finally {
      action.disabled = false;
    }
  }, 'terminal-error');
}

// Always redraws, so a closed session never leaves its notice behind.
// ---- The answer bar: the agent's own choices for a question Aterus can name, as big buttons
// above the composer. One tap sends the key that agent expects and says it went; the bar goes
// when the agent moves on. A question with no keys proved in the agent's source shows no bar,
// and the key bar answers it as before.
let drawnQuestion = null;

export function renderAnswers(question) {
  if (question === drawnQuestion) return;
  drawnQuestion = question;
  const options = answerOptions(question);
  setText($('answer-sent'), '');
  $('answer-bar').hidden = !options.length;
  $('answer-options').replaceChildren(...options.map(choice => {
    const button = element('button', 'answer-option' + (choice.id === 'no' ? ' answer-no' : ''), choice.label);
    button.type = 'button';
    if (choice.name !== choice.label) button.setAttribute('aria-label', choice.name);
    button.onclick = protect(async () => {
      await send(choice.send);
      setText($('answer-sent'), 'Sent. Waiting for the agent…');
    }, 'terminal-error');
    return button;
  }));
}

// Anything sent answers the question that was on screen — the same rule the computer applies to
// its own flag — so the choices go with the keystroke instead of staying until the next refresh.
// A bar left standing after an answer invites a second tap, and that tap would reach whatever
// the agent has moved on to. The confirmation under it is not touched: the tap writes it next.
export function clearAnswers() {
  drawnQuestion = null;
  $('answer-bar').hidden = true;
  $('answer-options').replaceChildren();
}

// The first choice, so a tap on a waiting session or an alert lands on the answer.
export function focusAnswers() {
  const first = $('answer-options').children[0];
  if (first && !$('answer-bar').hidden) first.focus();
  return !!first;
}

function clearProblem() {
  problemShown = null;
  renderProblem('');
}

function stopStream() {
  view.source?.close();
  view.source = null;
  clearTimeout(view.streamTimer);
  view.streamTimer = 0;
  view.streamWaiting = false;
}

// Poll instead, once queued stream output is written, so polling starts from the consumed offset.
function startPolling() {
  stopStream();
  clearInterval(view.outputTimer);
  const current = view.generation;
  view.writes.then(() => {
    if (view.generation !== current || !view.selected) return;
    clearInterval(view.outputTimer);
    pollOutput();
    view.outputTimer = setInterval(pollOutput, 500);
  });
}

// Run stream work in order, and only while the same terminal is open.
function queue(current, task) {
  view.writes = view.writes.then(() => (view.generation === current ? task() : undefined)).catch(() => {});
  return view.writes;
}

// Live output for the open session, from the last consumed offset. The page closes the
// EventSource on any error itself, so the browser never retries on its own (not even on 401).
function openStream() {
  stopStream();
  const sid = view.selected.id;
  const current = view.generation;
  const terminal = view.terminal;
  const source = new globalThis.EventSource('/api/output/stream?id=' + encodeURIComponent(sid) + '&offset=' + view.offset);
  view.source = source;
  const live = () => view.generation === current && view.source === source;
  const opened = Date.now();
  let heard = false;
  let delivered = false;
  const hear = () => {
    if (heard) return;
    heard = true;
    clearTimeout(view.streamTimer);
    if ($('terminal-error').textContent === STREAM_NOTICE) setText($('terminal-error'), '');
  };
  // Nothing at all within 20 s: a proxy is holding the stream back. Poll this session instead.
  view.streamTimer = setTimeout(() => { if (live() && !heard) startPolling(); }, FIRST_EVENT_MS);
  source.addEventListener('ping', () => { if (live()) hear(); });
  // A malformed event is handled like a dropped stream.
  const lost = () => { if (live()) streamLost(current, delivered || Date.now() - opened >= HEALTHY_MS); };
  source.addEventListener('output', event => {
    if (!live()) return;
    let bytes;
    try { bytes = decode(event.data); } catch (_) { return lost(); }
    hear();
    delivered = true;
    const offset = Number(event.lastEventId);
    // The offset advances only once xterm has consumed the bytes.
    queue(current, () => new Promise(resolve => terminal.write(bytes, resolve)).then(() => {
      if (view.generation === current && Number.isSafeInteger(offset)) view.offset = offset;
    }));
  });
  source.addEventListener('state', event => {
    if (!live()) return;
    let state;
    try { ({state} = JSON.parse(event.data)); } catch (_) { return lost(); }
    hear();
    queue(current, () => {
      view.selected.state = state;
      renderState(state, terminal);
    });
  });
  // Finished: everything was delivered. One last read picks up the final state and problem.
  source.addEventListener('end', () => {
    if (!live()) return;
    hear();
    stopStream();
    queue(current, () => pollOutput());
  });
  // The host's problem check: a code, or '' once the agent no longer shows it.
  source.addEventListener('problem', event => {
    if (!live()) return;
    let code;
    try { ({code} = JSON.parse(event.data)); } catch (_) { return lost(); }
    hear();
    queue(current, () => renderProblem(typeof code === 'string' ? code : ''));
  });
  // Too many open streams: the host said so and closed this one. Poll at once; nothing to probe.
  source.addEventListener('limit', () => {
    if (!live()) return;
    hear();
    startPolling();
  });
  source.addEventListener('signed-out', lost);
  source.onerror = lost;
}

// The stream dropped. One normal request tells a signed-out device (401: the sign-in screen
// takes over, nothing retries) from network trouble (wait for the connection to come back)
// from a stream that keeps failing while the host answers (3 in a row: poll instead). Only a
// stream that delivered output or lasted 30 s resets the count, so a proxy that lets the first
// ping through and then cuts the connection cannot cause endless one-second reconnects.
async function streamLost(current, healthy) {
  stopStream();
  if (healthy) view.streamFailures = 0;
  setText($('terminal-error'), STREAM_NOTICE);
  try {
    await api('/api/state');
  } catch (error) {
    if (view.generation !== current || error.status === 401) return;
    view.streamWaiting = true;
    connectionTrouble();
    return;
  }
  if (view.generation !== current) return;
  if (++view.streamFailures >= STREAM_DROPS) return startPolling();
  view.streamTimer = setTimeout(() => reopen(current), retryDelay(view.streamFailures - 1));
}

// Reopen after every queued write, so the offset is the last byte xterm consumed.
async function reopen(current) {
  await view.writes;
  if (view.generation === current && view.selected && !view.source) openStream();
}

// The connection is back (or the host restarted): resume a stream that was waiting for it.
onReconnect(() => {
  if (view.selected && view.streamWaiting) {
    view.streamWaiting = false;
    reopen(view.generation);
  }
  // A lookup that never got an answer is asked again the moment the host answers anything.
  if (!view.selected && waitingFor && currentHash() === '#/sessions/' + waitingFor) {
    openById(waitingFor).catch(error => toast(error.message));
  }
});

export function showTab(tab) {
  $('session-page').dataset.tab = tab;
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
  renderContextStatus(session.context || null);
  view.offset = 0;
  view.lastSnapshot = null;
  const current = view.generation;
  const controls = await api('/api/agent-controls?agent=' + encodeURIComponent(session.agent));
  if (view.generation !== current || view.selected?.id !== session.id) return;
  view.selected.controls = controls;
  renderKeys(session.agent, controls);
  setText($('session-announce'), '');
  $('terminal-help').textContent = HELP[session.attachment_kind] || controls.notice || DEFAULT_HELP;
  $('stop-session').textContent = session.attachment_kind ? 'Detach' : 'End session';
  $('output').replaceChildren();
  // A message half typed before leaving this session comes back with it, and with it alone, so
  // opening another session never shows someone else's half-sentence. Handoff fills the box
  // itself after this, and keeps its prompt.
  $('terminal-input').value = draftFor(session.id);
  // Opened from a waiting row or an alert: the answer is the first thing in reach, not the
  // bottom of a terminal the reader has to scroll. Drawn from scratch, so one session never
  // opens showing the answer another session was asked, or a confirmation left from it.
  clearAnswers();
  renderAnswers(session.question || '');
  $('terminal-error').textContent = '';
  $('session-heading').textContent = session.title;
  $('terminal-agent').textContent = agentById(session.agent).name.toUpperCase() + (signIn?.id === session.id ? ' · SIGN-IN' : '');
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
  // Terminal snapshots refresh by polling; everything else streams, with polling as the
  // fallback — except on a connection the host says cannot carry a stream, where polling is not
  // a fallback but the way live output works, from the first moment and after every reload.
  if (session.attachment_kind === 'terminal-view' || typeof globalThis.EventSource !== 'function' || buffered()) {
    await pollOutput();
    view.outputTimer = setInterval(pollOutput, 500);
    return;
  }
  openStream();
}

// Input is delivered strictly in order, and only to the session it was typed into.
export function send(text) {
  const sid = view.selected?.id;
  const current = view.generation;
  if (!sid || view.selected.state !== 'running') return Promise.reject(new Error('This terminal is no longer running'));
  clearAnswers();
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
  openContext(view.selected.id);
  openSheet($('handoff-dialog'));
}

export function bindTerminal({refresh, loadFiles}) {
  $('close-terminal').onclick = leaveSession;
  $('ended-back').onclick = leaveSession;
  // Deep links and Back/Forward: #/sessions/:id opens that session; any other route closes
  // the page. Neither ever stops the agent.
  onRoute('session', protect(async ({id}) => {
    if (view.selected?.id === id) return;
    ownsEntry = false;
    await openById(id);
  }));
  // The waiting page: ask again now, or give up on it and go back to the list.
  $('session-waiting-retry').onclick = protect(async () => {
    const id = waitingFor;
    if (!id) return;
    checkNow();  // the connection banner asks at the same moment, so one answer settles both
    await openById(id);
  }, 'terminal-error');
  $('session-waiting-back').onclick = () => {
    clearWaiting();
    leaveSession();
  };
  // Leaving the session page closes it. Back to Sessions returns focus to the opener.
  onEveryRoute(route => {
    placeNotices(route.name === 'session');
    if (route.name === 'session') return false;
    clearWaiting();
    if (view.selected) closeTerminal();
    if (route.name === 'sessions') return restoreFocus();
    returnFocusId = null;
    return false;
  });
  // The box empties as the message leaves, so a quick second Enter has nothing to send twice;
  // if sending fails, the text comes back.
  const submitPrompt = protect(async () => {
    const field = $('terminal-input');
    const text = field.value;
    if (!text) return;
    const input = promptInput(text);
    field.value = '';
    saveDraft(view.selected?.id, '');
    resetComposer();
    try {
      await send(input);
    } catch (error) {
      if (!field.value) field.value = text;
      resetComposer();
      throw error;
    }
  }, 'terminal-error');
  $('input-form').onsubmit = event => {
    event.preventDefault();
    return submitPrompt();
  };
  // Keep what is typed, for this session and this tab only. Sending or ending clears it.
  $('terminal-input').addEventListener('input', () => {
    saveDraft(view.selected?.id, $('terminal-input').value);
  });
  // Detach leaves the original agent running, so it acts at once. End session asks first.
  let ending = null;
  const stop = async id => {
    await api('/api/stop', {id});
    // The end card may already be showing; then the toast would only cover it.
    if (view.selected?.id === id && ['running', 'viewing', 'stopping'].includes(view.renderedState)) {
      toast(view.selected.attachment_kind ? 'Detaching…' : 'Ending session…');
    }
  };
  $('stop-session').onclick = protect(async () => {
    if (!view.selected) return;
    if (view.selected.attachment_kind) return stop(view.selected.id);
    ending = view.selected.id;
    openSheet($('end-dialog'));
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

  $('handoff-open').onclick = () => {
    $('keys-dialog').close();
    openHandoff();
  };
  bindSessionTools({view, send, applyFontSize: setTerminalFontSize, showTab, openFiles: loadFiles, openHandoff, submit: submitPrompt});
  bindSessionActions({view, refresh, leave: leaveSession});
  $('handoff-close').onclick = () => $('handoff-dialog').close();
  bindContext({sid: () => view.selected?.id, closeDialog: () => $('handoff-dialog').close()});
  // The session page says whether an agent started with a context has confirmed reading it, and
  // offers the agent's own choices while it waits for an answer.
  store.stateHooks.push(state => {
    const session = view.selected && state.sessions.find(item => item.id === view.selected.id);
    renderContextStatus(session?.context || null);
    renderAnswers(session?.question || '');
  });
  $('handoff-form').onsubmit = protect(async event => {
    event.preventDefault();
    const sid = view.selected?.id;
    if (!sid) throw new Error('Open a source session first');
    if (!hasContext() && !$('handoff-context').value.trim()) throw new Error('Write instructions for the next agent, or build a context.');
    $('handoff-submit').disabled = true;
    try {
      const extra = await contextForHandoff();
      const session = await api('/api/handoff', {id: sid, agent: $('handoff-agent').value, context: $('handoff-context').value, ...extra});
      handoffDone();
      leaveSheetEntries();  // the session it hands off to takes this address over
      $('handoff-dialog').close();
      await refresh();
      await showSession(session);
      $('terminal-input').value = session.handoff_prompt || '';
      toast(handoffNotice(session));
    } finally {
      $('handoff-submit').disabled = false;
    }
  }, 'handoff-error');
}
