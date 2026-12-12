// Connection to the host: refresh the workspace every 4 s while online (every 30 s while the
// app is hidden, to spare the battery; at once when it shows again); after a failure,
// retry with backoff (1, 2, 4, 8, 16, then every 30 s, with jitter) and say so in one
// banner. A 401 stops everything (the sign-in screen explains it). A new host instance
// id means Aterus restarted on the computer. The live region speaks only on a change.
import {$} from './dom.js';
import {store} from './store.js';

const REFRESH_MS = 4000;
const HIDDEN_MS = 30_000;
const hidden = () => globalThis.document?.hidden === true;
const refreshDelay = () => (hidden() ? HIDDEN_MS : REFRESH_MS);
// A poll that has not finished by now counts as a host we cannot reach. Something in the
// middle -- a tunnel, or a computer that went to sleep mid-answer -- can accept the connection
// and then answer nothing at all. Without a deadline that promise never settles, so the page
// would go on saying "Online" with no banner, and nothing would schedule another check.
const POLL_MS = 10_000;
const BACKOFF_S = [1, 2, 4, 8, 16, 30];
const MAX_MS = 30_000;
const RESTARTED = 'Aterus restarted on your computer. Sessions that were running have stopped.';
const OFFLINE = "You're offline. Aterus reconnects when the network is back.";
const LABELS = {online: 'Online', reconnecting: 'Reconnecting', offline: 'Offline'};
const ANNOUNCE = {
  online: 'Connected to Aterus again.',
  reconnecting: 'Lost the connection to Aterus on your computer. Reconnecting.',
  offline: OFFLINE,
};

let refresher = null;
let running = false;
let run = 0;           // increases on every check and on stop, so late answers are ignored
let timer = 0;
let ticker = 0;
let retryAt = 0;
let failures = 0;
let checking = false;
let state = 'online';
let instance = null;
let restarted = false;
let waiting = false;   // something (a live stream) waits to hear that the host answers again
const reconnectListeners = [];

// Called after the connection comes back, and after the host restarted.
export function onReconnect(listener) {
  reconnectListeners.push(listener);
}

// Delay before retry number `attempt` (0-based): the schedule, ±20 % jitter, never over 30 s.
export function retryDelay(attempt) {
  const base = BACKOFF_S[Math.min(attempt, BACKOFF_S.length - 1)] * 1000;
  return Math.min(MAX_MS, Math.round(base * (0.8 + Math.random() * 0.4)));
}

function announce(text) {
  $('connection-announce').textContent = text;
}

function render() {
  const chip = $('connection-chip');
  $('connection-state').textContent = LABELS[state];
  for (const name of Object.keys(LABELS)) chip.classList.toggle(name, name === state);
  const message = $('connection-message');
  if (state === 'offline') {
    message.textContent = OFFLINE;
  } else if (state === 'reconnecting') {
    const seconds = Math.max(1, Math.ceil((retryAt - Date.now()) / 1000));
    message.textContent = checking
      ? "Can't reach Aterus on your computer. Reconnecting…"
      : "Can't reach Aterus on your computer. Reconnecting… retrying in " + seconds + ' s';
  } else if (restarted) {
    message.textContent = RESTARTED;
  }
  $('connection-banner').hidden = state === 'online' && !restarted;
  $('connection-retry').hidden = state !== 'reconnecting';
  $('connection-dismiss').hidden = !(state === 'online' && restarted);
}

function notifyReconnect() {
  waiting = false;
  for (const listener of reconnectListeners) listener();
}

function setState(next) {
  if (next === state) return render();
  const previous = state;
  state = next;
  render();
  announce(ANNOUNCE[next]);
  if (next === 'online' && previous !== 'online') notifyReconnect();
}

function clearTimers() {
  clearTimeout(timer);
  clearInterval(ticker);
  timer = 0;
  ticker = 0;
}

function schedule(ms) {
  clearTimers();
  timer = setTimeout(check, ms);
}

// The host could not be reached (or answered with an error other than 401).
function trouble() {
  const delay = retryDelay(failures++);
  retryAt = Date.now() + delay;
  schedule(delay);
  setState(globalThis.navigator?.onLine === false ? 'offline' : 'reconnecting');
  // The countdown changes the banner text only; the live region already spoke.
  if (state === 'reconnecting') ticker = setInterval(render, 1000);
}

async function check() {
  if (!running) return;
  clearTimers();
  const current = ++run;
  checking = true;
  if (state === 'reconnecting') render();
  // The race, not the abort, is what keeps this loop moving: a fetch layer that ignores the
  // signal must not be able to wedge the page. The abort is the tidy-up that frees the socket.
  const deadline = new AbortController();
  let expire = 0;
  try {
    await Promise.race([
      refresher(deadline.signal),
      new Promise((_, reject) => {
        expire = setTimeout(() => reject(Object.assign(new Error('poll deadline'), {code: 'POLL_TIMEOUT'})), POLL_MS);
      }),
    ]);
  } catch (error) {
    if (current !== run || !running) return;
    checking = false;
    if (error.status === 401) return stopConnection();
    return trouble();
  } finally {
    clearTimeout(expire);
    deadline.abort();
  }
  if (current !== run || !running) return;
  checking = false;
  failures = 0;
  schedule(refreshDelay());
  const next = store.state?.instance;
  const fresh = !!(instance && next && next !== instance);
  if (next) instance = next;
  const wasOnline = state === 'online';
  if (fresh) restarted = true;
  setState('online');  // tells listeners when coming back
  if (fresh) announce(RESTARTED);
  // Still waiting means the outage was too brief to leave 'online' (or a restart): tell them now.
  if (waiting || (fresh && wasOnline)) notifyReconnect();
}

// Ask the host now: Retry now, or the network coming back.
export function checkNow() {
  if (running) check();
}

// Something else (a live stream) lost the host. It hears onReconnect once the host answers,
// even if this check finds it already back. Check at once unless a retry is already planned.
export function connectionTrouble() {
  if (!running) return;
  waiting = true;
  if (state === 'online') check();
}

// Start after the first successful refresh; that state's instance id is the baseline.
export function startConnection(refresh) {
  stopConnection();
  refresher = refresh;
  running = true;
  failures = 0;
  instance = store.state?.instance || null;
  schedule(refreshDelay());
  $('connection-retry').onclick = () => checkNow();
  $('connection-dismiss').onclick = () => { restarted = false; render(); };
  // The same function is only ever added once, however often this starts.
  globalThis.addEventListener?.('online', networkBack);
  globalThis.addEventListener?.('offline', networkGone);
  globalThis.document?.addEventListener?.('visibilitychange', visibilityChanged);
}

// Hidden: the next check waits 30 s. Shown again: check now. A retry already planned stays.
function visibilityChanged() {
  if (!running || state !== 'online' || checking) return;
  if (hidden()) schedule(HIDDEN_MS);
  else check();
}

function networkBack() {
  if (state !== 'online') checkNow();
}

function networkGone() {
  if (running) setState('offline');
}

// Sign-out or the pairing screen: no more checks, nothing on screen.
export function stopConnection() {
  running = false;
  run++;
  clearTimers();
  checking = false;
  waiting = false;
  state = 'online';
  restarted = false;
  render();
}
