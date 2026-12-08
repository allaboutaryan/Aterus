// Devices view (owner computer): HTTPS phone connection, pairing QR codes,
// approval of pending phones, and the list of paired devices.
import {api} from '../api.js';
import {$, element, protect} from '../dom.js';
import {store} from '../store.js';
import {showPage} from './workspace.js';

const READY_STATES = ['connected', 'running', 'ready', 'configured'];
const RUNNING_STATES = ['connected', 'running', 'ready', 'starting'];

// Accept only a bare HTTPS origin: no credentials, path, query or fragment.
export function originFrom(result) {
  const value = result.public_origin || result.connection?.origin || '';
  try {
    const url = new URL(value);
    const bare = url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash && url.pathname === '/';
    return bare ? url.origin : '';
  } catch (_) {
    return '';
  }
}

export async function loadDevices() {
  const list = $('devices-list');
  list.replaceChildren();
  if (!store.state.owner) {
    list.textContent = 'Device management is available on the owner Mac.';
    return;
  }
  const devices = await api('/api/devices');
  for (const device of devices) {
    const row = element('div', 'device-row');
    row.append(element('span', '', device.name + (device.owner ? ' · owner' : '')));
    const revoke = element('button', 'secondary', 'Revoke');
    revoke.disabled = !!device.owner;
    revoke.onclick = protect(async () => {
      await api('/api/revoke', {hash: device.hash});
      await loadDevices();
    });
    row.append(revoke);
    list.append(row);
  }
}

// Owner phone setup. All pairing state lives in this closure, in memory only.
export function createPhoneSetup() {
  const panel = $('phone-setup');
  const start = $('phone-start');
  const stop = $('phone-stop');
  const create = $('phone-create');
  const qr = $('phone-qr');
  const code = $('phone-code');
  const address = $('phone-address');
  const copy = $('phone-copy');
  const expires = $('phone-expires');
  const requests = $('phone-requests');
  const errors = $('phone-error');
  let activeOrigin = '';
  let pairingUrl = '';
  let expiresAt = 0;
  let ownerPolling = false;
  let ownerEpoch = 0;
  let qrGeneration = 0;
  const checked = new Set();

  function clearPairing(message = '') {
    qrGeneration++;
    pairingUrl = '';
    expiresAt = 0;
    qr.hidden = true;
    qr.removeAttribute('src');
    code.textContent = '';
    address.hidden = true;
    address.removeAttribute('href');
    address.textContent = '';
    copy.hidden = true;
    expires.textContent = message;
  }

  function renderConnection(result) {
    const connection = result.connection || {};
    const origin = originFrom(result);
    const ready = !!origin && READY_STATES.includes(connection.state);
    const nextOrigin = ready ? origin : '';
    if (nextOrigin !== activeOrigin) clearPairing(activeOrigin ? 'Connection changed. Create a new QR code.' : '');
    activeOrigin = nextOrigin;
    const running = RUNNING_STATES.includes(connection.state);
    $('phone-status').textContent = ready ? 'Phone access is ready'
      : connection.state === 'starting' ? 'Starting your HTTPS connection…' : 'Phone access is off';
    $('phone-details').textContent = connection.error || (ready ? origin
      : connection.installed === false ? 'Cloudflared is not installed on this computer. Install cloudflared, then try again.'
        : 'Enable a temporary tunnel or configure an HTTPS origin when starting Aterus.');
    start.disabled = running || connection.installed === false;
    start.textContent = connection.state === 'starting' ? 'Connecting…' : 'Enable phone access';
    stop.hidden = !running;
    create.disabled = !ready;
    if (!ready && pairingUrl) clearPairing('Connect again, then create a fresh QR code.');
  }

  async function action(task) {
    errors.textContent = '';
    try {
      await task();
    } catch (error) {
      errors.textContent = error.message;
    }
  }

  function requestRow(item) {
    const row = element('div', 'phone-request');
    row.append(element('strong', '', item.name || 'Unnamed device'), element('p', 'phone-verification', item.verification));
    const label = element('label', 'phone-verify');
    const check = element('input');
    check.type = 'checkbox';
    check.disabled = !item.verification;
    check.checked = !!item.verification && checked.has(item.id);
    label.append(check, element('span', '', 'The verification matches my phone.'));
    const approve = element('button', 'primary', 'Approve device');
    approve.type = 'button';
    approve.disabled = !check.checked;
    check.onchange = () => {
      if (check.checked) checked.add(item.id);
      else checked.delete(item.id);
      approve.disabled = !check.checked;
    };
    const reject = element('button', 'secondary', 'Reject');
    reject.type = 'button';
    approve.onclick = () => action(async () => {
      approve.disabled = true;
      await api('/api/pair-approve', {id: item.id});
      checked.delete(item.id);
      await refreshOwner();
    });
    reject.onclick = () => action(async () => {
      reject.disabled = true;
      await api('/api/pair-reject', {id: item.id});
      checked.delete(item.id);
      await refreshOwner();
    });
    const buttons = element('div', 'phone-actions');
    buttons.append(approve, reject);
    row.append(label, buttons);
    return row;
  }

  function renderRequests(items) {
    requests.replaceChildren();
    const current = new Set(items.map(item => item.id));
    for (const id of checked) if (!current.has(id)) checked.delete(id);
    if (!items.length) return;
    requests.append(element('h3', '', 'Approve your phone'),
      element('p', 'phone-note', 'Compare the verification code on both screens. Approve only a device you recognize.'));
    for (const item of items) requests.append(requestRow(item));
  }

  async function refreshOwner() {
    if (ownerPolling || !store.state?.owner) return;
    ownerPolling = true;
    const epoch = ownerEpoch;
    try {
      const result = await api('/api/connect');
      if (epoch !== ownerEpoch) return;
      renderConnection(result);
      const items = await api('/api/pair-requests');
      if (epoch !== ownerEpoch) return;
      renderRequests(Array.isArray(items) ? items : items.requests || []);
    } catch (error) {
      if (epoch !== ownerEpoch) return;
      clearPairing('Connection could not be verified. Retry before creating a new QR code.');
      activeOrigin = '';
      create.disabled = true;
      errors.textContent = error.message;
    } finally {
      ownerPolling = false;
    }
  }

  start.onclick = () => action(async () => {
    start.disabled = true;
    ownerEpoch++;
    try {
      renderConnection(await api('/api/connect/start', {}));
      await refreshOwner();
    } catch (error) {
      start.disabled = false;
      throw error;
    }
  });

  stop.onclick = () => action(async () => {
    stop.disabled = true;
    ownerEpoch++;
    activeOrigin = '';
    create.disabled = true;
    clearPairing('Tunnel stopped. Previously paired devices stay registered.');
    try {
      renderConnection(await api('/api/connect/stop', {}));
      await refreshOwner();
    } finally {
      stop.disabled = false;
    }
  });

  create.onclick = () => action(async () => {
    if (!activeOrigin) return;
    const origin = activeOrigin;
    const version = qrGeneration;
    create.disabled = true;
    try {
      const result = await api('/api/pairing', {});
      if (activeOrigin !== origin || version !== qrGeneration) return;
      const url = new URL(result.url);
      if (url.origin !== origin || url.pathname !== '/' || url.search || !url.hash.startsWith('#pair=')) {
        throw new Error('Pairing link did not match the active HTTPS connection. Try again.');
      }
      pairingUrl = url.href;
      expiresAt = Date.now() + Math.max(0, Number(result.expires_in) || 0) * 1000;
      code.textContent = result.code;
      qr.src = '/api/pairing/qr?code=' + encodeURIComponent(result.code);
      qr.hidden = false;
      qr.onerror = () => {
        qr.hidden = true;
        expires.textContent = 'QR unavailable. Open the phone link below instead.';
      };
      address.href = pairingUrl;
      address.textContent = pairingUrl;
      address.hidden = false;
      copy.hidden = false;
      copy.textContent = 'Copy phone link';
      expires.textContent = 'Expires in ' + Math.ceil((expiresAt - Date.now()) / 60000) + ' minutes. Scan with your phone camera.';
    } finally {
      create.disabled = !activeOrigin;
    }
  });

  copy.onclick = () => action(async () => {
    if (!pairingUrl) return;
    try {
      await navigator.clipboard.writeText(pairingUrl);
      copy.textContent = 'Copied';
    } catch (_) {
      throw new Error('Copy is unavailable here. Select and copy the phone link shown above.');
    }
  });

  // Runs every few seconds: owner-only visibility, live status, QR expiry.
  function tick() {
    const owner = !!store.state?.owner;
    panel.hidden = !owner;
    if (owner && !$('devices-page').classList.contains('hidden')) refreshOwner();
    if (expiresAt && Date.now() >= expiresAt) clearPairing('QR code expired. Create a new one.');
  }

  panel.hidden = !store.state?.owner;
  return {refreshOwner, tick};
}

export function bindDevices() {
  const phone = createPhoneSetup();
  $('devices-nav').onclick = protect(async () => {
    showPage('devices');
    phone.refreshOwner();
    await loadDevices();
  });
  $('workspace-nav').onclick = () => showPage('workspace');
  setInterval(phone.tick, 3000);
  return phone;
}
