// Sign-in: owner bootstrap from the startup URL, and phone pairing that waits for
// approval on the computer. Pairing secrets stay in memory, never in storage.
//
// Pairing is also where the sealed channel is agreed. This phone makes a key pair, sends the
// public half with its request, and learns the computer's own only once the owner has approved
// — the step they confirm by typing six digits. The private half is not extractable, so no
// script can read it back out — not even this one, and not a shell update that should never
// have shipped. What it can do is outlive the page, because the browser will keep a key it
// cannot export: see keystore.js. Without that, closing the Home Screen icon lost the channel
// and the phone had to be paired again to come back through the relay.
import {api} from '../api.js';
import {clearChannel, loadChannel, saveChannel} from '../keystore.js';
import {channel as makeChannel, derive, generate} from '../seal.js';
import {retryDelay, startConnection, stopConnection} from '../connection.js';
import {$, protect} from '../dom.js';
import {store} from '../store.js';
import {forgetPush} from './push.js';
import {closeTerminal} from './terminal.js';
import {forgetDrawn, refresh} from './workspace.js';

// The agreed channel, for the relay transport to use. Null until a pairing is approved or one
// is read back from storage, and null again the moment this phone signs out.
let channel = null;

export function sealedChannel() {
  return channel;
}

// Both halves of giving it up: out of memory now, and off the device. Sign-out and revocation
// are the same event from here — the keys stop being a way in, so they stop being kept.
export function forgetChannel() {
  channel = null;
  return clearChannel();
}

// Rebuild a saved channel from what the browser kept. The counters come back with it, so a phone
// that reopens still refuses every frame it had already accepted.
function restore(record) {
  return makeChannel({
    send: record.send, receive: record.receive, room: record.room,
    sent: record.sent, received: record.received, remember: saveChannel,
  });
}

export function showAuth() {
  hideUnreachable();
  $('shell').classList.add('hidden');
  $('auth').classList.remove('hidden');
  stopConnection();
  closeTerminal();
}

// Views that hold their own signed-in state (such as owner pairing) register a reset here.
const resets = [];
export function onSignedOut(reset) {
  resets.push(reset);
}

// Forget everything the workspace showed and return to the sign-in screen. This is where both
// signing out and being revoked arrive, so it is where the channel is given up.
function forget() {
  channel = null;
  // Started here and handed back, so a caller that can wait for the key to be off the device
  // does. Nothing on screen waits for storage, but a revoked device should not be told it is
  // signed out before its key is gone.
  const cleared = clearChannel().catch(() => false);
  store.state = null;
  store.lastStates = {};
  forgetDrawn();
  for (const id of ['sessions', 'agent-list', 'agent-cards', 'devices-list', 'phone-requests']) $(id).replaceChildren();
  for (const reset of resets) reset();
  showAuth();
  return cleared;
}

// The host answered 401 after this device was signed in: revoked, idle too long or signed
// out elsewhere. Forget everything it showed, say so once, and stop polling; no retries.
export async function signedOut() {
  const wasSignedIn = !!store.state;
  const cleared = forget();
  if (wasSignedIn) $('auth-error').textContent = 'This device was signed out. Pair again.';
  await cleared;
}

// Read a one-time owner token from #owner=…, remove it from the address bar
// before the network request, then keep the workspace state fresh (connection.js
// refreshes every 4 s and handles reconnecting, offline and restarts).
export async function boot() {
  stopConnection();
  // A phone reopening its Home Screen icon has a channel on the device but none in memory. Read
  // it back before anything wants to use it; a phone with nothing saved simply has none.
  if (!channel) {
    const saved = await loadChannel();
    if (saved) channel = restore(saved);
  }
  const token = new URLSearchParams(location.hash.slice(1)).get('owner');
  if (token) {
    history.replaceState(null, '', location.pathname);
    await api('/api/bootstrap', {token});
  }
  await refresh();
  startConnection(refresh);
}

// Move a #pair=CODE fragment into the form and strip it from the address bar.
export function claimPairCode() {
  const fragment = new URLSearchParams(location.hash.slice(1));
  const code = fragment.get('pair');
  if (!code) return;
  fragment.delete('pair');
  const rest = fragment.toString();
  history.replaceState(null, '', location.pathname + location.search + (rest ? '#' + rest : ''));
  $('pair-code').value = code;
  // Scanned from the computer's QR code: those 12 characters are a token the phone sends, not
  // something to read, retype, or mistake for the 6-digit code shown next. Hide the field, and
  // do not repeat the step the scan has already done. A link typed by hand still shows both.
  $('pair-code-field').hidden = true;
  $('pair-intro').hidden = true;
  $('pair-hint').textContent = 'Name this device and tap Connect device.';
}

// The phone's side of pairing: request with the code from the QR, show the 6-digit code to
// type on the computer, then open the workspace once approved. Every end state offers one
// clear way back ("Start again").
// The one line the page shows when the code has to be typed or scanned. index.html carries the
// same sentence for the first paint; test_connect_phone.cjs holds the two together.
const SCAN_HINT = 'On your computer, open Aterus → Devices and scan the QR code it shows.';

const PROBLEMS = {
  PAIRING_INVALID: 'This pairing code is not valid any more. Create a new QR code on your computer and scan it.',
};

// m:ss left until the pairing request expires, never below 0:00.
function remaining(deadline) {
  const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

export function createPhonePairing({onApproved = boot} = {}) {
  const form = $('pair-form');
  const fields = $('pair-fields');
  const submit = $('pair-submit');
  const waiting = $('phone-waiting');
  const message = $('pair-message');
  const verification = $('pair-verification');
  const restart = $('pair-restart');
  const expiry = $('pair-expiry');
  const hint = $('pair-hint');
  let pending = null;
  let generation = 0;

  const show = (text, code = '') => {
    message.textContent = text;
    verification.textContent = code ? code.slice(0, 3) + ' ' + code.slice(3) : '';
    expiry.textContent = code && pending ? 'Code expires in ' + remaining(pending.deadline) : '';
    waiting.hidden = false;
    hint.hidden = true;
  };
  // An end state: no code on screen, no more polling, one way to start again.
  const finish = text => {
    pending = null;
    generation++;
    show(text);
    restart.hidden = false;
    submit.disabled = false;
  };
  const waitingMessage = () => 'Type this code on your computer to approve this phone. Waiting for approval…';

  restart.onclick = () => {
    pending = null;
    generation++;
    waiting.hidden = true;
    restart.hidden = true;
    hint.hidden = false;
    expiry.textContent = '';
    fields.hidden = false;
    // The scanned token is dead once a request ends, so the form comes back whole: a fresh scan
    // fills it again, and a code read off the computer can be typed in.
    $('pair-code-field').hidden = false;
    $('pair-intro').hidden = false;
    hint.textContent = SCAN_HINT;
    submit.disabled = false;
    $('auth-error').textContent = '';
    $('pair-code').focus();
  };

  // The two halves of the channel, once the owner has said yes. A computer that cannot seal
  // frames sends no relay block, and this returns null: the phone then uses the tunnel, which is
  // what it did before any of this existed.
  async function agree(request, relay) {
    if (!request.keys || !relay || !relay.room || !relay.public) return null;
    try {
      const keys = await derive(request.keys.privateKey, relay.public, 'phone', request.keys.public);
      // A channel rather than two bare keys: the counters that keep a frame from being replayed
      // live inside it, so nothing that sends on this has to remember them.
      const agreed = makeChannel({
        send: keys.send, receive: keys.receive, room: relay.room, remember: saveChannel,
      });
      // Written down now, so the next visit does not have to pair again. A browser that will not
      // keep it is not a reason to refuse a pairing the owner just approved: the phone works,
      // it simply forgets when it closes.
      await saveChannel(agreed.record());
      return agreed;
    } catch (error) {
      // A key this phone cannot agree on is not a reason to refuse a pairing the owner approved.
      return null;
    }
  }

  async function poll(version) {
    if (!pending || version !== generation) return;
    if (Date.now() >= pending.deadline) {
      finish('This request expired. Create a new QR code on your computer and scan it.');
      return;
    }
    try {
      const result = await api('/api/pair-status', {id: pending.id, secret: pending.secret});
      if (version !== generation) return;
      if (result.state === 'approved') {
        // The computer answers with its public key and the room only now, after approval.
        channel = await agree(pending, result.relay);
        pending = null;
        generation++;
        restart.hidden = true;
        show('Approved. Opening your computer workspace…');
        submit.disabled = false;
        try {
          await onApproved();
          // The workspace is open: leave a clean form behind for a later sign-out.
          waiting.hidden = true;
          verification.textContent = '';
          fields.hidden = false;
          hint.hidden = false;
        } catch (error) {
          $('auth-error').textContent = 'Paired, but the workspace could not load. Reload to reconnect. ' + error.message;
        }
        return;
      }
      if (result.state === 'rejected') {
        finish('This phone was not approved. The request was rejected on the computer, or the code was typed wrong three times. Create a new QR code to try again.');
        return;
      }
      if (result.state === 'expired') {
        finish('This request expired. Create a new QR code on your computer and scan it.');
        return;
      }
      show(waitingMessage(), pending.verification);
    } catch (_) {
      show('Connection interrupted. Still trying… Type this code on your computer:', pending.verification);
    }
    setTimeout(() => poll(version), 1500);
  }

  form.onsubmit = async event => {
    event.preventDefault();
    if (pending) return;
    $('auth-error').textContent = '';
    submit.disabled = true;
    try {
      // A key pair per pairing, so pairing again rotates it. If this browser has no WebCrypto
      // the request still goes without a key, and this phone reaches the computer the old way.
      const keys = await generate().catch(() => null);
      const result = await api('/api/pair-request', {
        code: $('pair-code').value.trim(), name: $('device-name').value.trim(),
        ...(keys ? {public: keys.public} : {}),
      });
      if (!result.id || !result.secret || !result.verification) {
        throw new Error('The computer did not return a valid pairing request. Scan a fresh QR code and try again.');
      }
      pending = {
        id: result.id, secret: result.secret, verification: result.verification,
        deadline: Date.now() + (Number(result.expires_in) || 600) * 1000,
        keys,
      };
      $('pair-code').value = '';
      fields.hidden = true;
      // Giving up is always one tap away; the request simply expires on the computer.
      restart.hidden = false;
      show(waitingMessage(), pending.verification);
      const version = ++generation;
      setTimeout(() => poll(version), 1500);
    } catch (error) {
      $('auth-error').textContent = PROBLEMS[error.code] || error.message;
      submit.disabled = false;
    }
  };
}

export function bindAuth({onApproved = boot} = {}) {
  createPhonePairing({onApproved});
  $('logout').onclick = protect(async () => {
    await api('/api/logout', {});
    forget();
    // The sealed channel goes with the sign-in it belonged to, and off the device with it.
    // Signing in again pairs again, which agrees a new key pair rather than reusing the one
    // this phone just gave up. Never holds up signing out.
    forgetChannel().catch(() => {});
    // This browser stops receiving alerts too; never holds up signing out.
    forgetPush().catch(() => {});
  });
}

// Starting failed. Only "not paired" (401) or a rejected owner link (403) means sign in.
// Anything else means the computer did not answer properly: a paired phone must not look
// signed out, so say what is wrong and keep trying with the same backoff as the banner.
const UNREACHABLE_DETAIL = "Aterus on your computer isn't answering. Nothing is lost: if this phone was paired, it still is.";
const PROBLEM_DETAIL = 'Aterus on your computer had a problem answering. Nothing is lost.';
let failures = 0;
let retryTimer = 0;
let retryNow = null;
let listening = false;

function hideUnreachable() {
  clearTimeout(retryTimer);
  retryNow = null;
  failures = 0;
  $('unreachable').classList.add('hidden');
}

export function bootFailed(error, retry) {
  clearTimeout(retryTimer);
  if (error?.status === 401 || error?.status === 403) {
    showAuth();
    $('auth-error').textContent = error.message;
    return;
  }
  $('shell').classList.add('hidden');
  $('auth').classList.add('hidden');
  $('auth-error').textContent = '';
  $('unreachable').classList.remove('hidden');
  $('unreachable-detail').textContent = error?.code === 'UNREACHABLE' ? UNREACHABLE_DETAIL : PROBLEM_DETAIL;
  const again = () => {
    if (retryNow !== again) return;
    clearTimeout(retryTimer);
    $('unreachable-status').textContent = 'Trying again…';
    retry().then(hideUnreachable, next => bootFailed(next, retry));
  };
  retryNow = again;
  $('unreachable-retry').onclick = again;
  const delay = retryDelay(failures++);
  $('unreachable-status').textContent = 'Trying again in ' + Math.ceil(delay / 1000) + ' s.';
  retryTimer = setTimeout(again, delay);
  if (!listening) {
    listening = true;
    globalThis.addEventListener?.('online', () => retryNow?.());
  }
}
