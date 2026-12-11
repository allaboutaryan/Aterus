// Notifications on this device (Push to iPhone). The browser asks for permission only when the
// user taps "Turn on notifications". Each device manages its own subscription; the host keeps
// it until this device turns it off, signs out or is revoked. After a tap on an alert the page
// opens the session that needs an answer.
import {api} from '../api.js';
import {$, setText} from '../dom.js';
import {allowAgainSteps, appleMobile, homeScreenApp} from '../install.js';

// Set when the user turns notifications on here, so a launch may send the subscription again
// (a browser can change its endpoint) without asking anything.
const CHOSEN = 'aterus.push';
const SESSION = /^[A-Za-z0-9_-]{1,64}$/;
const TAP_WINDOW = 60000;

let state = null;
let tapped = null;

function remember(on) {
  try {
    if (on) globalThis.localStorage?.setItem(CHOSEN, 'on');
    else globalThis.localStorage?.removeItem(CHOSEN);
  } catch (_) {
    // Storage blocked: renewal at launch just does not happen.
  }
}

function chosen() {
  try {
    return globalThis.localStorage?.getItem(CHOSEN) === 'on';
  } catch (_) {
    return false;
  }
}

const iosOutsideHomeScreen = () => appleMobile() && !homeScreenApp();

// 'ok', 'home-screen' (iPhone or iPad Safari: push works only in the Home Screen app) or 'unsupported'.
export function pushSupport() {
  const g = globalThis;
  if (g.isSecureContext && g.navigator?.serviceWorker && g.PushManager && g.Notification) return 'ok';
  return iosOutsideHomeScreen() ? 'home-screen' : 'unsupported';
}

// Whether this device chose alerts and still has permission, and whether it has blocked them.
// Both answer from the device alone, so a page that only wants to offer alerts asks the host
// nothing. The host's own record of the subscription is read in Settings, and resent at launch.
export function pushOn() {
  return chosen() && pushSupport() === 'ok' && globalThis.Notification.permission === 'granted';
}

export function pushBlocked() {
  return pushSupport() === 'ok' && globalThis.Notification.permission === 'denied';
}

// The exact steps back, from the one place that holds them.
export const blockedAdvice = allowAgainSteps;

function keyBytes(text) {
  const base = String(text).replace(/-/g, '+').replace(/_/g, '/');
  const raw = globalThis.atob(base + '='.repeat((4 - (base.length % 4)) % 4));
  return Uint8Array.from(raw, character => character.charCodeAt(0));
}

function sameKey(buffer, bytes) {
  if (!buffer) return false;
  const current = new Uint8Array(buffer);
  return current.length === bytes.length && current.every((value, index) => value === bytes[index]);
}

// serviceWorker.ready never settles if the worker failed to register: give up after a while.
const READY_WAIT = 3000;

async function currentSubscription() {
  try {
    const registration = await Promise.race([globalThis.navigator.serviceWorker.ready,
      new Promise((_, reject) => setTimeout(() => reject(new Error('not ready')), READY_WAIT))]);
    return {registration, subscription: await registration.pushManager.getSubscription()};
  } catch (_) {
    return {registration: null, subscription: null};
  }
}

// Send this browser's subscription to the host, making one if needed. A subscription made for
// another host key (the data folder was reset) is replaced.
async function subscribe() {
  const key = keyBytes(state.key);
  const {registration} = await currentSubscription();
  if (!registration) throw new Error('Notifications are not ready yet. Reload Aterus and try again.');
  let subscription = await registration.pushManager.getSubscription();
  if (subscription && !sameKey(subscription.options?.applicationServerKey, key)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ||= await registration.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: key});
  const data = subscription.toJSON();
  return api('/api/push/subscribe', {endpoint: data.endpoint, keys: {p256dh: data.keys?.p256dh, auth: data.keys?.auth}});
}

function minutes(value) {
  const match = /^(\d{2}):(\d{2})$/.exec(value || '');
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

function clock(value) {
  return String(Math.floor(value / 60)).padStart(2, '0') + ':' + String(value % 60).padStart(2, '0');
}

function statusText(support) {
  if (support === 'home-screen') return 'On iPhone and iPad, open Aterus from your Home Screen to turn on notifications.';
  if (support !== 'ok') return 'This browser cannot show notifications from Aterus.';
  if (!state) return '';
  if (!state.available) return 'Notifications are off on this computer: they need the cryptography package, which the Aterus desktop app includes.';
  if (state.subscribed) return 'On. This device gets an alert when a session needs you.';
  if (globalThis.Notification.permission === 'denied') return 'Notifications are blocked for Aterus. ' + blockedAdvice();
  return 'Off.';
}

function render() {
  const support = pushSupport();
  const on = !!state?.subscribed && support === 'ok';
  const blocked = support === 'ok' && globalThis.Notification.permission === 'denied';
  $('push-enable').hidden = on || support !== 'ok' || !state?.available || blocked;
  $('push-test').hidden = !on;
  $('push-disable').hidden = !on;
  $('push-options').hidden = !on;
  setText($('push-status'), statusText(support));
  if (!on) return;
  $('push-show-text').checked = !!state.show_text;
  const quiet = state.quiet_start !== null && state.quiet_start !== undefined;
  $('push-quiet').checked = quiet;
  $('push-quiet-times').hidden = !quiet;
  if (quiet) {
    $('push-quiet-start').value = clock(state.quiet_start);
    $('push-quiet-end').value = clock(state.quiet_end);
  }
}

// Settings page: read this device's state. Never asks for permission.
export async function showPush() {
  setText($('push-error'), '');
  try {
    state = await api('/api/push');
  } catch (error) {
    state = null;
    setText($('push-error'), error.message);
  }
  render();
}

async function saveSettings() {
  setText($('push-error'), '');
  const quiet = !!$('push-quiet').checked;
  $('push-quiet-times').hidden = !quiet;
  const body = {
    show_text: !!$('push-show-text').checked,
    quiet_start: quiet ? minutes($('push-quiet-start').value) : null,
    quiet_end: quiet ? minutes($('push-quiet-end').value) : null,
    tz: new Date().getTimezoneOffset(),
  };
  try {
    state = await api('/api/push/settings', body);
  } catch (error) {
    setText($('push-error'), error.message);
    render();  // back to what the computer kept
    setText($('push-error'), error.message);
  }
}

// Turn alerts on for this device, from Settings or from the Finish setting up card. The browser
// is asked here and nowhere else, straight after the user's tap. Returns '' when they are on,
// or what to tell the user.
export async function turnOnPush() {
  try {
    const permission = await globalThis.Notification.requestPermission();
    if (permission !== 'granted') return 'Notifications were not allowed. ' + blockedAdvice();
    // The card can turn alerts on without Settings ever being opened: read the key first.
    if (!state) state = await api('/api/push');
    if (!state.available) return statusText('ok');
    state = await subscribe();
    remember(true);
    return '';
  } catch (error) {
    return error.message || 'Notifications could not be turned on.';
  }
}

export function bindPush() {
  $('push-enable').onclick = async () => {
    setText($('push-error'), await turnOnPush());
    render();
  };
  $('push-disable').onclick = async () => {
    setText($('push-error'), '');
    try {
      const {subscription} = await currentSubscription();
      await subscription?.unsubscribe();
      remember(false);
      state = await api('/api/push/unsubscribe', {});
    } catch (error) {
      setText($('push-error'), error.message);
    }
    render();
  };
  $('push-test').onclick = async () => {
    setText($('push-error'), '');
    try {
      await api('/api/push/test', {});
      setText($('push-status'), 'Test alert sent. It can take a few seconds to arrive.');
    } catch (error) {
      setText($('push-error'), error.message);
    }
  };
  $('push-show-text').onchange = saveSettings;
  $('push-quiet').onchange = saveSettings;
  $('push-quiet-start').onchange = saveSettings;
  $('push-quiet-end').onchange = saveSettings;
}

// At launch, once signed in: send the subscription again, since a browser may change its
// endpoint or lose it when the Home Screen app is removed and added again. Only if the user
// turned notifications on here and permission still stands; never prompts.
export async function renewPush() {
  if (!chosen() || pushSupport() !== 'ok' || globalThis.Notification.permission !== 'granted') return;
  try {
    state = await api('/api/push');
    if (state.available) state = await subscribe();
  } catch (_) {
    // Offline or refused: Settings shows the state when opened.
  }
}

// Signing out: this browser stops receiving alerts too.
export async function forgetPush() {
  remember(false);
  if (pushSupport() !== 'ok') return;
  const {subscription} = await currentSubscription();
  try {
    await subscription?.unsubscribe();
  } catch (_) {
    // The host forgets the subscription anyway.
  }
}

async function jump() {
  const tap = tapped;
  if (!tap || Date.now() - tap.at > TAP_WINDOW) {
    tapped = null;
    return;
  }
  let waiting;
  try {
    waiting = ((await api('/api/attention')).sessions || []).map(session => session.id);
  } catch (_) {
    return;  // kept: tried again the next time the page shows
  }
  if (tapped === tap) tapped = null;
  // A test alert names no session: it opens the list, never some other waiting session.
  const target = !tap.session ? '' : waiting.length === 1 ? waiting[0] : (waiting.includes(tap.session) ? tap.session : '');
  globalThis.location.hash = target && SESSION.test(target) ? '#/sessions/' + target : '#/sessions';
}

// The service worker tells an open page about a tap; the page then opens the one session that
// needs an answer (or the tapped one, if several do), once it is visible.
export function bindPushTaps() {
  globalThis.navigator?.serviceWorker?.addEventListener?.('message', event => {
    if (event.data?.type !== 'ATERUS_PUSH_TAP') return;
    const session = typeof event.data.session === 'string' && SESSION.test(event.data.session) ? event.data.session : '';
    tapped = {at: Date.now(), session};
    if (globalThis.document.visibilityState !== 'hidden') jump();
  });
  globalThis.document.addEventListener?.('visibilitychange', () => {
    if (globalThis.document.visibilityState === 'visible' && tapped) jump();
  });
}
