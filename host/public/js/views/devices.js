// Devices view (owner computer): a guided three-step phone pairing (connect, scan, type the
// phone's code), and the list of paired devices with rename and revoke.
import {api} from '../api.js';
import {codeField} from '../code-field.js';
import {$, element, openSheet, protect, setText} from '../dom.js';
import {onRoute} from '../router.js';
import {store} from '../store.js';
import {onSignedOut} from './auth.js';

// 'verifying' is deliberately not a ready state: the address exists, but until this computer
// has answered a request sent to it over the internet, handing it to a phone means handing out
// a name the phone's resolver may have just cached as missing, for up to a minute.
const READY_STATES = ['connected', 'running', 'ready', 'configured'];
const RUNNING_STATES = ['connected', 'running', 'ready', 'starting', 'verifying'];
const STARTING_STATES = ['starting', 'verifying'];
// Said on the computer while the address answers from the internet but this computer cannot
// resolve it yet: a phone on this Wi-Fi resolves names the same way, so it can still be told
// the server does not exist. The address does work, so the QR code is still offered; what this
// adds is what to do if the phone says it cannot find it. One copy, shown in both places.
const LOCAL_WAIT = 'Your Wi-Fi may need up to a minute to find this address. If your phone says it '
  + "can't find the server, wait a moment and try again, or turn off Wi-Fi on the phone to use mobile data.";
const NAME_LIMIT = 40;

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

// ---- Wording for the device list.

const plural = (count, word) => count + ' ' + word + (count === 1 ? '' : 's');
const day = seconds => new Date(seconds * 1000).toLocaleDateString('en-US', {month: 'short', day: 'numeric', year: 'numeric'});

export function lastSeenText(seen, now = Date.now()) {
  if (!seen) return 'Last seen: unknown';
  const minutes = Math.floor((now / 1000 - seen) / 60);
  if (minutes < 2) return 'Active now';
  if (minutes < 60) return 'Last seen ' + plural(minutes, 'minute') + ' ago';
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return 'Last seen ' + plural(hours, 'hour') + ' ago';
  const days = Math.floor(hours / 24);
  return days === 1 ? 'Last seen yesterday' : 'Last seen ' + plural(days, 'day') + ' ago';
}

// Devices paired before dates were recorded say so, rather than showing an invented date.
export function pairedText(device) {
  if (device.created) return 'Paired ' + day(device.created);
  if (device.paired_before) return 'Paired before ' + day(device.paired_before);
  return 'Paired: unknown';
}

// ---- Paired devices: rename and revoke, each behind a dialog.

let chosen = null;
const renameButtons = new Map();  // device hash → its Rename button in the current list

function deviceRow(device) {
  const row = element('li', 'device-row');
  const identity = element('div', 'device-identity');
  identity.append(element('strong', 'device-name', device.name));
  // One marker after the name: "This device" for this one, otherwise its kind, unless the
  // name already says it (the computer is named "This computer" by default).
  const kind = device.owner ? 'This computer' : 'Phone';
  const tags = element('span', 'device-tags');
  if (device.current) tags.append(element('span', 'device-current', 'This device'));
  else if (kind !== device.name) tags.textContent = kind;
  identity.append(tags);
  const meta = element('p', 'device-meta', pairedText(device) + ' · ' + lastSeenText(device.seen));
  const actions = element('div', 'device-actions');
  const rename = element('button', 'secondary', 'Rename');
  rename.type = 'button';
  rename.setAttribute('aria-label', 'Rename ' + device.name);
  rename.onclick = () => openRename(device, rename);
  renameButtons.set(device.hash, rename);
  actions.append(rename);
  // The owner's own computer signs out from Settings; it is never revoked from here.
  if (!device.owner) {
    const revoke = element('button', 'secondary', 'Revoke access');
    revoke.type = 'button';
    revoke.setAttribute('aria-label', 'Revoke access for ' + device.name);
    revoke.onclick = () => openRevoke(device, revoke);
    actions.append(revoke);
  }
  row.append(identity, meta, actions);
  return row;
}

export async function loadDevices() {
  const list = $('devices-list');
  if (!store.state?.owner) {
    list.replaceChildren(element('li', 'muted', 'Device management is available on the owner computer.'));
    return;
  }
  renderDevices(await api('/api/devices'));
}

// The devices the list shows now, by hash: what "a new device appeared" is measured against.
let shownHashes = new Set();

function renderDevices(devices) {
  shownHashes = new Set(devices.map(device => device.hash));
  renameButtons.clear();
  $('devices-list').replaceChildren(...devices.map(deviceRow));
}

function openRevoke(device, opener) {
  chosen = {device, opener};
  setText($('revoke-title'), 'Revoke ' + device.name + '?');
  $('revoke-error').textContent = '';
  openSheet($('revoke-dialog'));
}

function openRename(device, opener) {
  chosen = {device, opener};
  $('rename-input').value = device.name;
  $('rename-error').textContent = '';
  openSheet($('rename-dialog'));
}

function bindDeviceDialogs() {
  $('revoke-cancel').onclick = () => $('revoke-dialog').close();
  $('revoke-confirm').onclick = protect(async () => {
    const {device} = chosen;
    $('revoke-confirm').disabled = true;
    try {
      await api('/api/revoke', {hash: device.hash});
    } finally {
      $('revoke-confirm').disabled = false;
    }
    $('revoke-dialog').close();
    $('devices-status').textContent = device.name + ' was signed out. Pair it again to use it.';
    await loadDevices();
    $('devices-list-title').focus();
  }, 'revoke-error');
  $('rename-cancel').onclick = () => $('rename-dialog').close();
  $('rename-form').onsubmit = protect(async event => {
    event.preventDefault();
    const name = $('rename-input').value.trim();
    if (!name || name.length > NAME_LIMIT) {
      $('rename-error').textContent = 'Use 1 to 40 characters.';
      return;
    }
    const {device} = chosen;
    const result = await api('/api/device-name', {hash: device.hash, name});
    $('rename-error').textContent = '';
    $('rename-dialog').close();
    $('devices-status').textContent = 'Renamed to ' + result.name + '.';
    await loadDevices();
    // The list was rebuilt: focus the new Rename button for this device.
    (renameButtons.get(device.hash) || $('devices-list-title')).focus();
  }, 'rename-error');
}

// ---- Owner phone pairing. All pairing state lives in this closure, in memory only.
// panel.dataset.state: off → ready → qr → approve → paired, or expired / failed.

// There is one pairing panel, and it is used in two places: it stands on the Devices page, and
// the guided setup borrows it for its phone step. One panel rather than a copy means one poll,
// one tunnel state, and a one-use code that can only ever be on screen once. The page the panel
// is standing in says when it polls, so a panel nobody can see asks the computer nothing.
let panelPage = 'devices-page';
let live = null;

export function movePhoneSetup(parent, page) {
  const panel = $('phone-setup');
  panelPage = page;
  // Wherever the panel is borrowed, the page borrowing it has already named this task in its
  // own heading and words. The panel's heading stays for a screen reader, which reads a section
  // by its name; its intro gives way rather than saying the same thing twice on one screen.
  // This travels with the panel, so whatever route brings it home brings its heading back.
  const borrowed = page !== 'devices-page';
  $('phone-setup-title').classList.toggle('visually-hidden', borrowed);
  $('phone-intro').hidden = borrowed;
  if (panel.parentElement === parent) return;
  parent.append(panel);
  // Its new home may have had it put away for a while: say what the connection is now.
  live?.refreshOwner();
}

// A pairing ends in one of three ways, and whoever is showing the panel may need to know: the
// guided setup's phone step is finished the moment a phone is paired. Nothing here needs a
// listener, and a listener never changes what the panel does.
const pairingWatchers = [];

export function onPairing(watcher) {
  pairingWatchers.push(watcher);
}

export function createPhoneSetup() {
  const panel = $('phone-setup');
  const start = $('phone-start');
  const stop = $('phone-stop');
  const create = $('phone-create');
  const qr = $('phone-qr');
  const code = $('phone-code');
  const link = $('phone-link');
  const address = $('phone-address');
  const copy = $('phone-copy');
  const expires = $('phone-expires');
  const requests = $('phone-requests');
  const result = $('pair-result');
  const errors = $('phone-error');
  let activeOrigin = '';
  let pairingUrl = '';
  let expiresAt = 0;
  let ownerPolling = false;
  let ownerEpoch = 0;
  let qrGeneration = 0;
  let outcome = null;  // {state, message} once a pairing ends: paired, expired or failed
  // An approved phone gets its sign-in a moment later, and only then is it a device. Until a
  // device the list does not show yet appears (or a minute passes), each tick checks for it:
  // {until, known} or null. The list re-renders only for that new device.
  let awaitingDevice = null;
  let checkingDevices = false;
  const rows = new Map();  // request id → row, kept across polls so typing is never wiped
  const fields = new Map();  // request id → its code field, so the cursor can be put in it
  const names = new Map();  // request id → name, to report a request that expired
  const decided = new Set();

  function setState(state) {
    panel.dataset.state = state;
    create.textContent = state === 'paired' ? 'Pair another phone'
      : state === 'expired' || state === 'failed' ? 'Create a new QR code' : 'Create QR code';
  }

  // The QR code and link carry a one-use code: drop them as soon as they are used or stale.
  function clearPairing(message = '') {
    qrGeneration++;
    pairingUrl = '';
    expiresAt = 0;
    qr.hidden = true;
    qr.removeAttribute('src');
    code.textContent = '';
    link.hidden = true;
    address.removeAttribute('href');
    address.textContent = '';
    copy.textContent = 'Copy phone link';
    expires.textContent = message;
  }

  function finish(state, message) {
    outcome = {state, message};
    result.textContent = message;
    for (const watcher of pairingWatchers) watcher(state);
  }

  function render() {
    if (!activeOrigin) setState('off');
    else if (rows.size) setState('approve');
    else if (pairingUrl) setState('qr');
    else setState(outcome ? outcome.state : 'ready');
  }

  function renderConnection(response) {
    const connection = response.connection || {};
    const origin = originFrom(response);
    const ready = !!origin && READY_STATES.includes(connection.state);
    const nextOrigin = ready ? origin : '';
    if (nextOrigin !== activeOrigin) clearPairing(activeOrigin ? 'Connection changed. Create a new QR code.' : '');
    activeOrigin = nextOrigin;
    const running = RUNNING_STATES.includes(connection.state);
    setText($('phone-status'), ready ? 'Phone access is ready'
      : connection.state === 'verifying' ? 'Getting your phone address ready…'
        : connection.state === 'starting' ? 'Starting your HTTPS connection…' : 'Phone access is off');
    setText($('phone-details'), connection.error || (ready ? origin
      : connection.installed === false ? 'Cloudflared is not installed on this computer. Install cloudflared, then try again.'
        : 'Enable a temporary tunnel or configure an HTTPS origin when starting Aterus.'));
    // Once access is ready (a tunnel or a configured HTTPS address), there is nothing to enable.
    const waiting = ready && connection.local_dns === 'pending';
    for (const id of ['phone-wait', 'phone-pair-wait']) {
      setText($(id), waiting ? LOCAL_WAIT : '');
      $(id).hidden = !waiting;
    }
    const enableHadFocus = globalThis.document?.activeElement === start;
    start.hidden = ready;
    $('phone-tunnel-note').hidden = ready;
    start.disabled = running || connection.installed === false;
    start.textContent = STARTING_STATES.includes(connection.state) ? 'Connecting…' : 'Enable phone access';
    stop.hidden = !running;
    create.disabled = !ready;
    // The Enable button just went away under the keyboard: continue at the next step.
    if (ready && enableHadFocus) create.focus();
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
    const row = element('li', 'phone-request');
    const form = element('form', 'phone-approve');
    const label = element('label', '', 'Code shown on ' + item.name);
    // The sixth digit approves: there is nothing to press afterwards. Approve phone stays for
    // anyone who would rather finish by hand, and for a code corrected after a wrong try.
    const input = codeField('approve-code-' + item.id, () => form.onsubmit({preventDefault() {}}));
    fields.set(item.id, input);
    label.append(input);
    const message = element('p', 'phone-error');
    message.setAttribute('role', 'alert');
    const approve = element('button', 'primary', 'Approve phone');
    const reject = element('button', 'secondary', 'Reject');
    reject.type = 'button';
    const buttons = element('div', 'phone-actions');
    buttons.append(approve, reject);
    form.append(label, buttons);
    form.onsubmit = async event => {
      event.preventDefault();
      const typed = String(input.value).replace(/\s+/g, '');
      if (!/^\d{6}$/.test(typed)) {
        message.textContent = 'Enter the 6-digit code shown on the phone.';
        input.focus();
        return;
      }
      message.textContent = '';
      approve.disabled = true;
      // Marked before the call, so a poll that lands meanwhile does not report it expired.
      decided.add(item.id);
      try {
        await api('/api/pair-approve', {id: item.id, code: typed});
        awaitingDevice = {until: Date.now() + 60_000, known: new Set(shownHashes)};
        settle(item.id, 'paired', item.name + ' is approved. It opens Aterus by itself in a moment.');
      } catch (error) {
        if (error.code === 'PAIRING_CODE_MISMATCH' || error.code === 'PAIRING_CODE_FORMAT') {
          decided.delete(item.id);
          message.textContent = error.message;
          input.value = '';
          input.focus();
          return;
        }
        settle(item.id, error.code === 'PAIRING_EXPIRED' ? 'expired' : 'failed', error.message);
      } finally {
        approve.disabled = false;
      }
      await refreshOwner();
    };
    reject.onclick = () => action(async () => {
      reject.disabled = true;
      decided.add(item.id);
      try {
        await api('/api/pair-reject', {id: item.id});
      } catch (error) {
        decided.delete(item.id);
        reject.disabled = false;
        throw error;
      }
      settle(item.id, 'failed', 'You rejected ' + item.name + '. Create a new QR code to pair a phone.');
      await refreshOwner();
    });
    row.append(element('strong', '', item.name), form, message);
    return row;
  }

  // A decision is final on this screen: the row goes at once and the result takes focus.
  function settle(id, state, message) {
    decided.add(id);
    rows.delete(id);
    fields.delete(id);
    requests.replaceChildren(...rows.values());
    finish(state, message);
    render();
    result.focus();
  }

  // A phone asked: say so politely, and bring the code step into view unless the owner is
  // typing in a field, which a jump would interrupt.
  function announceRequest(item) {
    result.textContent = item.name + ' wants to pair. Type the 6-digit code shown on that phone.';
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
    const still = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    $('pair-step-approve').scrollIntoView({block: 'nearest', behavior: still ? 'auto' : 'smooth'});
    // Nothing is left to do on this screen but type the six digits: the cursor starts there.
    fields.get(item.id)?.focus();
  }

  function renderRequests(all) {
    // A poll that left before a decision may still list it: decided requests never come back.
    const items = all.filter(item => !decided.has(item.id));
    const current = new Set(all.map(item => item.id));
    for (const id of [...rows.keys()]) {
      if (current.has(id)) continue;
      rows.delete(id);
      fields.delete(id);
      if (!decided.has(id)) finish('expired', 'The request from ' + names.get(id) + ' expired. Create a new QR code and scan it again.');
    }
    // Forget requests the computer no longer lists.
    for (const id of [...names.keys()]) if (!current.has(id) && !rows.has(id)) names.delete(id);
    for (const id of [...decided]) if (!current.has(id)) decided.delete(id);
    let asking = null;
    for (const item of items) {
      names.set(item.id, item.name);
      if (rows.has(item.id)) continue;
      rows.set(item.id, requestRow(item));
      // A phone used the code. It works once, so the QR code and link are spent.
      if (pairingUrl) clearPairing('');
      outcome = null;
      asking = item;
    }
    if (asking) announceRequest(asking);
    const ordered = items.map(item => rows.get(item.id));
    if (ordered.length !== requests.children.length || ordered.some((row, index) => requests.children[index] !== row)) {
      requests.replaceChildren(...ordered);
    }
    render();
  }

  async function refreshOwner() {
    if (ownerPolling || !store.state?.owner) return;
    ownerPolling = true;
    const epoch = ownerEpoch;
    try {
      const response = await api('/api/connect');
      if (epoch !== ownerEpoch) return;
      renderConnection(response);
      const items = await api('/api/pair-requests');
      if (epoch !== ownerEpoch) return;
      renderRequests(Array.isArray(items) ? items : items.requests || []);
    } catch (error) {
      if (epoch !== ownerEpoch) return;
      clearPairing('Connection could not be verified. Retry before creating a new QR code.');
      activeOrigin = '';
      create.disabled = true;
      errors.textContent = error.message;
      render();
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
      render();
    }
  });

  create.onclick = () => action(async () => {
    if (!activeOrigin) return;
    const origin = activeOrigin;
    const version = qrGeneration;
    create.disabled = true;
    try {
      const response = await api('/api/pairing', {});
      if (activeOrigin !== origin || version !== qrGeneration) return;
      const url = new URL(response.url);
      if (url.origin !== origin || url.pathname !== '/' || url.search || !url.hash.startsWith('#pair=')) {
        throw new Error('Pairing link did not match the active HTTPS connection. Try again.');
      }
      outcome = null;
      result.textContent = '';
      pairingUrl = url.href;
      expiresAt = Date.now() + Math.max(0, Number(response.expires_in) || 0) * 1000;
      code.textContent = response.code;
      qr.src = '/api/pairing/qr?code=' + encodeURIComponent(response.code);
      qr.hidden = false;
      qr.onerror = () => {
        qr.hidden = true;
        expires.textContent = 'QR unavailable. Open the phone link below on your phone instead.';
      };
      address.href = pairingUrl;
      address.textContent = pairingUrl;
      link.hidden = false;
      expires.textContent = 'Expires in ' + Math.ceil((expiresAt - Date.now()) / 60000) + ' minutes. Scan it with your phone camera.';
      render();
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

  // Owner-only visibility, live status, QR expiry.
  async function followNewDevice() {
    const waiting = awaitingDevice;
    if (Date.now() > waiting.until) { awaitingDevice = null; return; }
    if (checkingDevices) return;
    checkingDevices = true;
    try {
      const devices = await api('/api/devices');
      if (awaitingDevice !== waiting || !devices.some(device => !waiting.known.has(device.hash))) return;
      // Never replace a Rename or Revoke button that has focus or opened a dialog; the next tick tries again.
      if ($('devices-list').contains(document.activeElement) || $('revoke-dialog').open || $('rename-dialog').open) return;
      renderDevices(devices);
      awaitingDevice = null;
    } finally {
      checkingDevices = false;
    }
  }

  // Runs every second. A phone's request should show up at once while a QR code or a request
  // is out; otherwise the owner checks every third tick, as before.
  let ticks = 0;
  function tick() {
    const owner = !!store.state?.owner;
    panel.hidden = !owner;
    const busy = !!(expiresAt || rows.size || awaitingDevice);
    // A hidden page (another app in front, or the phone locked) does not poll; it catches up
    // within a few seconds of being shown again.
    if (owner && !document.hidden && !$(panelPage).hidden && (busy || ticks++ % 3 === 0)) {
      refreshOwner();
      if (awaitingDevice) followNewDevice().catch(() => {});
    }
    if (expiresAt && Date.now() >= expiresAt) {
      clearPairing('');
      finish('expired', 'This QR code expired before a phone used it. Create a new one.');
      render();
    }
  }

  // Signed out: drop the one-use QR code and link, forget requests, and ignore polls in flight.
  function reset() {
    ownerEpoch++;
    clearPairing('');
    activeOrigin = '';
    outcome = null;
    result.textContent = '';
    errors.textContent = '';
    awaitingDevice = null;
    rows.clear();
    fields.clear();
    names.clear();
    decided.clear();
    requests.replaceChildren();
    render();
  }

  panel.hidden = !store.state?.owner;
  render();
  live = {refreshOwner, reset, tick};
  return live;
}

export function bindDevices() {
  const phone = createPhoneSetup();
  onSignedOut(phone.reset);
  bindDeviceDialogs();
  const show = protect(async () => {
    $('devices-status').textContent = '';
    // However setup was left, the panel belongs here: take it back before showing the page.
    movePhoneSetup($('devices-phone-home'), 'devices-page');
    phone.refreshOwner();
    await loadDevices();
  });
  onRoute('devices', show);
  setInterval(phone.tick, 1000);
  return {phone, show};
}
