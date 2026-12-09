// Sign-in: owner bootstrap from the startup URL, and phone pairing that waits for
// approval on the computer. Pairing secrets stay in memory, never in storage.
import {api} from '../api.js';
import {$, protect} from '../dom.js';
import {closeTerminal} from './terminal.js';
import {refresh} from './workspace.js';

let stateTimer = 0;

export function showAuth() {
  $('shell').classList.add('hidden');
  $('auth').classList.remove('hidden');
  clearInterval(stateTimer);
  closeTerminal();
}

// Read a one-time owner token from #owner=…, remove it from the address bar
// before the network request, then keep the workspace state fresh.
export async function boot() {
  clearInterval(stateTimer);
  const token = new URLSearchParams(location.hash.slice(1)).get('owner');
  if (token) {
    history.replaceState(null, '', location.pathname);
    await api('/api/bootstrap', {token});
  }
  await refresh();
  stateTimer = setInterval(protect(refresh), 4000);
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
}

export function createPhonePairing({onApproved = boot} = {}) {
  const form = $('pair-form');
  const submit = $('pair-submit');
  const waiting = $('phone-waiting');
  let pending = null;
  let generation = 0;

  const show = message => {
    waiting.textContent = message;
    waiting.hidden = false;
  };
  const finish = message => {
    pending = null;
    generation++;
    show(message);
    submit.disabled = false;
  };
  const waitingMessage = () => 'Waiting for approval on your computer. Compare this verification code: ' + pending.verification;

  async function poll(version) {
    if (!pending || version !== generation) return;
    if (Date.now() >= pending.deadline) {
      finish('This request expired. Ask your computer for a new QR code.');
      return;
    }
    try {
      const result = await api('/api/pair-status', {id: pending.id, secret: pending.secret});
      if (version !== generation) return;
      if (result.state === 'approved') {
        pending = null;
        generation++;
        waiting.textContent = 'Approved. Opening your computer workspace…';
        submit.disabled = false;
        try {
          await onApproved();
        } catch (error) {
          $('auth-error').textContent = 'Paired, but the workspace could not load. Reload to reconnect. ' + error.message;
        }
        return;
      }
      if (result.state === 'rejected') {
        finish('The computer rejected this request. Check that you are pairing with the correct Mac.');
        return;
      }
      if (result.state === 'expired') {
        finish('This request expired. Ask your computer for a new QR code.');
        return;
      }
      waiting.textContent = waitingMessage();
    } catch (_) {
      waiting.textContent = 'Connection interrupted. Retrying your pairing request… Verification: ' + pending.verification;
    }
    setTimeout(() => poll(version), 1500);
  }

  form.onsubmit = async event => {
    event.preventDefault();
    if (pending) return;
    $('auth-error').textContent = '';
    submit.disabled = true;
    try {
      const result = await api('/api/pair-request', {code: $('pair-code').value.trim(), name: $('device-name').value.trim()});
      if (!result.id || !result.secret || !result.verification) {
        throw new Error('The computer did not return a valid pairing request. Scan a fresh QR code and try again.');
      }
      pending = {
        id: result.id, secret: result.secret, verification: result.verification,
        deadline: Date.now() + (Number(result.expires_in) || 600) * 1000,
      };
      $('pair-code').value = '';
      show(waitingMessage());
      const version = ++generation;
      setTimeout(() => poll(version), 1500);
    } catch (error) {
      $('auth-error').textContent = error.message;
      submit.disabled = false;
    }
  };
}

export function bindAuth({onApproved = boot} = {}) {
  createPhonePairing({onApproved});
  $('logout').onclick = protect(async () => {
    await api('/api/logout', {});
    showAuth();
  });
}
