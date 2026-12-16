// Devices page fixtures: the owner's guided phone pairing, the device list, rename and
// revoke, the pending badge and sign-out. No tunnel, browser, camera or phone is used.
const assert = require('node:assert/strict');
const {createHost, fail, load, tick} = require('./fixtures/dom.cjs');

const ORIGIN = 'https://example.trycloudflare.com';
const NOW = Date.UTC(2026, 11, 9, 12, 0, 0);
const DAY = 86400;

(async () => {
  const realNow = Date.now;
  let clock = NOW;
  Date.now = () => clock;
  const {store} = await load('store.js');
  const {bindDevices, lastSeenText, loadDevices, pairedText} = await load('views/devices.js');

  // ---- Wording for when a device was paired and last used.
  const now = NOW / 1000;
  assert.equal(lastSeenText(now - 30, NOW), 'Active now');
  assert.equal(lastSeenText(now - 5 * 60, NOW), 'Last seen 5 minutes ago');
  assert.equal(lastSeenText(now - 60 * 60, NOW), 'Last seen 1 hour ago');
  assert.equal(lastSeenText(now - 3 * 3600, NOW), 'Last seen 3 hours ago');
  assert.equal(lastSeenText(now - 1.5 * DAY, NOW), 'Last seen yesterday');
  assert.equal(lastSeenText(now - 12 * DAY, NOW), 'Last seen 12 days ago');
  assert.equal(lastSeenText(null, NOW), 'Last seen: unknown');
  assert.match(pairedText({created: now - DAY}), /^Paired \w{3} \d{1,2}, 2026$/);
  assert.match(pairedText({created: null, paired_before: now}), /^Paired before \w{3} \d{1,2}, 2026$/);
  assert.equal(pairedText({created: null, paired_before: null}), 'Paired: unknown');

  const DEVICES = () => [
    {hash: 'a'.repeat(64), name: 'This computer', owner: 1, seen: now, created: now - 40 * DAY, current: true, paired_before: null},
    {hash: 'b'.repeat(64), name: '<img src=x onerror=alert(1)>', owner: 0, seen: now - 2 * 3600, created: null, current: false, paired_before: now - 10 * DAY},
  ];
  const tags = row => row.children[0].children[1].text;

  function owner(extra = {}) {
    const h = createHost();
    store.state = {owner: true, sessions: [], agents: [], workspace: '/w', pending_pairs: 0};
    h.route({
      'GET /api/devices': DEVICES,
      'GET /api/connect': () => ({connection: {state: 'ready', installed: true}, public_origin: ORIGIN}),
      'GET /api/pair-requests': () => [],
      'POST /api/pairing': () => ({code: 'ABCDEF012345', expires_in: 600, url: ORIGIN + '/#pair=ABCDEF012345'}),
      ...extra,
    });
    h.$('devices-page').hidden = false;
    return h;
  }

  // ---- Device list: names as text, kind, this device, dates; the owner row has no Revoke.
  {
    const h = owner();
    bindDevices();
    await loadDevices();
    const rows = h.$('devices-list').children;
    assert.equal(rows.length, 2);
    const [mine, phone] = rows;
    assert.match(mine.text, /This computer/);
    assert.match(mine.text, /This device/);
    assert.match(mine.text, /Active now/);
    assert.match(phone.text, /<img src=x onerror=alert\(1\)>/, 'names render as text');
    assert.match(phone.text, /Phone/);
    assert.match(phone.text, /Paired before/);
    assert.match(phone.text, /Last seen 2 hours ago/);
    // One marker after the name: "This device" for this one, the kind for the others.
    assert.equal(tags(mine), 'This device', '"This computer" is not repeated');
    assert.equal(tags(phone), 'Phone');
    const buttons = row => row.children.at(-1).children;
    assert.deepEqual(buttons(mine).map(b => b.textContent), ['Rename']);
    assert.deepEqual(buttons(phone).map(b => b.textContent), ['Rename', 'Revoke access']);
    assert.equal(buttons(phone)[1].attributes['aria-label'], 'Revoke access for <img src=x onerror=alert(1)>');

    // Revoke asks first; keeping access sends nothing.
    await buttons(phone)[1].onclick();
    assert.equal(h.$('revoke-dialog').open, true);
    assert.equal(h.$('revoke-title').textContent, 'Revoke <img src=x onerror=alert(1)>?');
    assert.equal(h.requests('POST /api/revoke').length, 0);
    h.$('revoke-cancel').onclick();
    assert.equal(h.$('revoke-dialog').open, false);
    assert.equal(h.requests('POST /api/revoke').length, 0, 'Keep access sends nothing');
    await buttons(phone)[1].onclick();
    h.route({'POST /api/revoke': () => ({ok: true}), 'GET /api/devices': () => DEVICES().slice(0, 1)});
    await h.$('revoke-confirm').onclick();
    assert.deepEqual(h.requests('POST /api/revoke').map(call => call.body), [{hash: 'b'.repeat(64)}]);
    assert.equal(h.$('revoke-dialog').open, false);
    assert.equal(h.$('devices-list').children.length, 1, 'the list reloads');
    assert.equal(globalThis.document.activeElement, h.$('devices-list-title'), 'focus lands on the list heading');
    assert.match(h.$('devices-status').textContent, /signed out/);
  }

  // ---- Another owner browser that is not this one: kind shown once, never next to the same name.
  {
    const h = owner({'GET /api/devices': () => [
      {hash: 'c'.repeat(64), name: 'This computer', owner: 1, seen: now, created: now, current: false, paired_before: null},
      {hash: 'd'.repeat(64), name: 'Safari on Mac', owner: 1, seen: now, created: now, current: false, paired_before: null},
    ]});
    bindDevices();
    await loadDevices();
    const [same, other] = h.$('devices-list').children;
    assert.equal(tags(same), '', 'the name already says it');
    assert.equal(tags(other), 'This computer');
  }

  // ---- Rename: trimmed, 1 to 40 characters, server errors shown in the dialog.
  {
    const h = owner();
    bindDevices();
    await loadDevices();
    const rename = h.$('devices-list').children[1].children.at(-1).children[0];
    await rename.onclick();
    assert.equal(h.$('rename-dialog').open, true);
    assert.equal(h.$('rename-input').value, '<img src=x onerror=alert(1)>');
    const save = () => h.$('rename-form').onsubmit({preventDefault() {}});
    for (const bad of ['   ', 'x'.repeat(41)]) {
      h.$('rename-input').value = bad;
      await save();
      assert.match(h.$('rename-error').textContent, /1 to 40 characters/);
    }
    assert.equal(h.requests('POST /api/device-name').length, 0, 'obvious mistakes are caught before sending');
    h.route({'POST /api/device-name': () => fail(400, 'Use 1 to 40 characters, without control or formatting characters.', 'DEVICE_NAME_INVALID')});
    h.$('rename-input').value = 'odd‮name';
    await save();
    assert.equal(h.$('rename-dialog').open, true, 'a refused name keeps the dialog open');
    assert.match(h.$('rename-error').textContent, /formatting characters/);
    h.route({'POST /api/device-name': ({body}) => ({ok: true, name: body.name.trim()})});
    h.$('rename-input').value = '  Kitchen iPad  ';
    await save();
    assert.deepEqual(h.requests('POST /api/device-name').at(-1).body, {hash: 'b'.repeat(64), name: 'Kitchen iPad'});
    assert.equal(h.$('rename-dialog').open, false);
    assert.equal(h.$('rename-error').textContent, '');
    const fresh = h.$('devices-list').children[1].children.at(-1).children[0];
    assert.notEqual(fresh, rename, 'the list is rebuilt after a rename');
    assert.equal(globalThis.document.activeElement, fresh, 'focus returns to the renamed device, not a removed button');
  }

  // ---- Guided pairing: connect, QR, type the phone's code, paired.
  {
    let requests = [];
    const h = owner({'GET /api/pair-requests': () => requests});
    const {phone, show} = bindDevices();
    await show(); await tick();
    const panel = h.$('phone-setup');
    assert.equal(panel.dataset.state, 'ready', 'a ready connection asks for a QR code');
    assert.equal(h.$('phone-start').hidden, true, 'no disabled Enable button once access is ready');
    assert.equal(h.$('phone-tunnel-note').hidden, true);
    assert.equal(h.requests('POST /api/connect/start').length, 0, 'the tunnel starts only on explicit action');
    await h.$('phone-create').onclick();
    assert.equal(panel.dataset.state, 'qr');
    assert.equal(h.$('phone-qr').hidden, false);
    assert.equal(h.$('phone-link').hidden, false);
    assert.equal(h.$('phone-address').textContent, ORIGIN + '/#pair=ABCDEF012345');
    assert.match(h.$('phone-expires').textContent, /10 minutes/);

    // The phone scanned: the one-use code is spent, so the QR and link go away.
    requests = [{id: 'r1', name: 'Aryan phone', expires_at: now + 300}];
    await phone.refreshOwner();
    assert.equal(panel.dataset.state, 'approve');
    assert.equal(h.$('phone-qr').hidden, true, 'a used QR code is removed');
    assert.equal(h.$('phone-link').hidden, true);
    assert.equal(h.$('phone-address').textContent, '', 'the used link is not kept on screen');
    assert.ok(h.$('pair-step-approve').scrolled, 'the code step scrolls into view when a phone asks');
    assert.equal(h.$('pair-step-approve').scrolled.block, 'nearest');
    assert.match(h.$('pair-result').textContent, /Aryan phone wants to pair\. Type the 6-digit code/);
    const row = h.$('phone-requests').children[0];
    assert.match(row.text, /Aryan phone/);
    const [form] = row.children.filter(child => child.tag === 'form');
    const input = form.children[0].children[0];
    assert.equal(globalThis.document.activeElement, input,
      'the cursor waits in the code field: typing the six digits is the only thing left to do');
    assert.equal(input.attributes.inputmode, 'numeric');
    assert.equal(input.attributes.autocomplete, 'one-time-code');
    assert.equal(input.attributes.maxlength, '6');
    const approve = () => form.onsubmit({preventDefault() {}});

    input.value = '12';
    await approve();
    assert.equal(h.requests('POST /api/pair-approve').length, 0);
    assert.match(row.text, /Enter the 6-digit code/);

    h.route({'POST /api/pair-approve': () => fail(400, 'That code does not match the phone. 2 tries left.', 'PAIRING_CODE_MISMATCH')});
    input.value = '111111';
    await approve();
    assert.deepEqual(h.requests('POST /api/pair-approve')[0].body, {id: 'r1', code: '111111'});
    assert.match(row.text, /2 tries left/);
    assert.equal(input.value, '', 'a wrong code is cleared');
    assert.equal(globalThis.document.activeElement, input, 'and focus returns to the code field');

    // The sixth digit approves by itself: there is nothing to press once the code is in.
    input.value = '22222';
    await input.oninput();
    assert.equal(h.requests('POST /api/pair-approve').length, 1, 'five digits ask nothing of the host');
    input.value = '222222';
    await input.oninput();
    assert.deepEqual(h.requests('POST /api/pair-approve').at(-1).body, {id: 'r1', code: '222222'},
      'the code goes the moment it is complete');
    assert.equal(input.value, '', 'and a wrong one is cleared, ready for the next try');

    // Polling keeps the same row, so typing is never wiped. The poll runs every second while a
    // request is out, and typing six digits takes longer than that: a redraw that replaced the
    // row would take the code with it and leave Approve phone pressing nothing.
    const approveButton = form.children[1].children[0];
    input.value = '12';
    input.focus();
    await phone.refreshOwner();
    assert.equal(h.$('phone-requests').children[0], row, 'the same row, not a new one');
    assert.equal(input.value, '12', 'and the half-typed code is still in it');
    assert.equal(globalThis.document.activeElement, input, 'with the cursor where it was');
    assert.equal(approveButton.disabled, false, 'Approve phone is still there to press');
    // Several polls in a row, as a slow typist would meet, change nothing.
    input.value = '1234';
    for (let poll = 0; poll < 5; poll++) await phone.refreshOwner();
    assert.equal(h.$('phone-requests').children[0], row);
    assert.equal(input.value, '1234', 'five polls later the code is still being typed');
    assert.equal(globalThis.document.activeElement, input);
    assert.equal(approveButton.disabled, false);
    input.value = '12';

    h.route({'POST /api/pair-approve': () => ({state: 'approved'})});
    input.value = ' 123456 ';
    await approve();
    assert.deepEqual(h.requests('POST /api/pair-approve').at(-1).body, {id: 'r1', code: '123456'});
    assert.equal(h.$('phone-requests').children.length, 0, 'a decided request leaves the list at once');
    assert.equal(panel.dataset.state, 'paired');
    assert.equal(globalThis.document.activeElement, h.$('pair-result'), 'focus moves to the result, not a removed field');
    // A poll that left before the approval still lists the request: it must not come back.
    await phone.refreshOwner();
    assert.equal(h.$('phone-requests').children.length, 0, 'a stale poll cannot bring a decided row back');
    assert.equal(panel.dataset.state, 'paired');
    requests = [];
    await phone.refreshOwner();
    assert.equal(panel.dataset.state, 'paired');
    assert.match(h.$('pair-result').textContent, /Aryan phone is approved/);
    assert.equal(h.$('phone-create').textContent, 'Pair another phone');

    // The phone gets its sign-in a moment after approval, so its device appears only then. Each
    // 3-second tick checks the list; it re-renders only when a new device shows up, and not while
    // focus is inside the list, so a focused Rename or Revoke button is never replaced.
    let devices = DEVICES();
    h.route({'GET /api/devices': () => devices});
    const names = () => h.$('devices-list').children.map(row => row.text).join(' | ');
    const shown = h.$('devices-list').children;
    const before = h.requests('GET /api/devices').length;
    phone.tick(); await tick();
    assert.ok(h.requests('GET /api/devices').length > before, 'the list is checked while the approved phone signs in');
    assert.equal(h.$('devices-list').children, shown, 'no change, no re-render');
    devices = [...DEVICES(), {hash: 'e'.repeat(64), name: 'Aryan phone', owner: 0, seen: now, created: now, current: false, paired_before: null}];
    globalThis.document.activeElement = shown[0];
    phone.tick(); await tick();
    assert.equal(h.$('devices-list').children, shown, 'not while focus is inside the list');
    globalThis.document.activeElement = null;
    h.$('revoke-dialog').open = true;
    phone.tick(); await tick();
    assert.equal(h.$('devices-list').children, shown, 'not while a device dialog is open');
    h.$('revoke-dialog').open = false;
    phone.tick(); await tick();
    assert.match(names(), /Aryan phone/, 'the new phone appears without leaving Devices');
    const settled = h.requests('GET /api/devices').length;
    phone.tick(); await tick();
    phone.tick(); await tick();
    assert.equal(h.requests('GET /api/devices').length, settled, 'checking stops once the phone appears');
  }

  // ---- A second phone asking while the owner types a code: no jump away from the field.
  {
    let requests = [{id: 'q1', name: 'First', expires_at: now + 300}];
    const h = owner({'GET /api/pair-requests': () => requests});
    const {phone, show} = bindDevices();
    await show(); await tick();
    await phone.refreshOwner();
    const input = h.$('phone-requests').children[0].children.find(child => child.tag === 'form').children[0].children[0];
    input.tagName = 'INPUT';
    input.focus();
    delete h.$('pair-step-approve').scrolled;
    requests = [...requests, {id: 'q2', name: 'Second', expires_at: now + 300}];
    await phone.refreshOwner();
    assert.equal(h.$('pair-step-approve').scrolled, undefined, 'typing in a field is never interrupted by a scroll');
    assert.equal(globalThis.document.activeElement, input);
    assert.match(h.$('pair-result').textContent, /Second wants to pair/, 'the new request is still announced');
  }

  // ---- A hidden page does not poll for requests every second; it catches up when shown.
  {
    const h = owner();
    const {phone, show} = bindDevices();
    await show(); await tick();
    const polls = () => h.requests('GET /api/pair-requests').length;
    const before = polls();
    globalThis.document.hidden = true;
    for (let i = 0; i < 6; i++) phone.tick();
    await tick();
    assert.equal(polls(), before, 'no polling while the page is hidden');
    globalThis.document.hidden = false;
    phone.tick(); phone.tick(); phone.tick();
    await tick();
    assert.ok(polls() > before, 'polling resumes when the page is visible');
  }

  // ---- Three wrong codes: the request is rejected and a new QR code is the way back.
  {
    const h = owner({
      'GET /api/pair-requests': () => [{id: 'r2', name: 'Phone', expires_at: now + 300}],
      'POST /api/pair-approve': () => fail(400, 'That code did not match three times, so the request was rejected. Scan a new QR code on the phone.', 'PAIRING_REJECTED'),
    });
    const {phone, show} = bindDevices();
    await show(); await tick();
    const form = h.$('phone-requests').children[0].children.find(child => child.tag === 'form');
    form.children[0].children[0].value = '999999';
    h.route({'GET /api/pair-requests': () => []});
    await form.onsubmit({preventDefault() {}});
    await phone.refreshOwner();
    assert.equal(h.$('phone-setup').dataset.state, 'failed');
    assert.match(h.$('pair-result').textContent, /rejected/);
    assert.equal(h.$('phone-create').disabled, false, 'a new QR code is one click away');
  }

  // ---- A request that disappears undecided expired; so does a QR code left too long.
  {
    let requests = [{id: 'r3', name: 'Tablet', expires_at: now + 300}];
    const h = owner({'GET /api/pair-requests': () => requests});
    const {phone, show} = bindDevices();
    await show(); await tick();
    requests = [];
    await phone.refreshOwner();
    assert.equal(h.$('phone-setup').dataset.state, 'expired');
    assert.match(h.$('pair-result').textContent, /request from Tablet expired/);

    await h.$('phone-create').onclick();
    assert.equal(h.$('phone-setup').dataset.state, 'qr');
    clock += 601 * 1000;
    phone.tick();
    assert.equal(h.$('phone-setup').dataset.state, 'expired');
    assert.equal(h.$('phone-qr').hidden, true);
    assert.match(h.$('pair-result').textContent, /QR code expired/);
    clock = NOW;
  }

  // ---- A failed Reject can be tried again.
  {
    const h = owner({
      'GET /api/pair-requests': () => [{id: 'r4', name: 'Phone', expires_at: now + 300}],
      'POST /api/pair-reject': () => fail(500, 'Could not reach the computer.', 'INTERNAL'),
    });
    const {show} = bindDevices();
    await show(); await tick();
    const reject = h.$('phone-requests').children[0].children.find(child => child.tag === 'form').children[1].children[1];
    assert.equal(reject.textContent, 'Reject');
    await reject.onclick();
    assert.match(h.$('phone-error').textContent, /Could not reach/);
    assert.equal(reject.disabled, false, 'the owner can try again');
    assert.equal(h.$('phone-requests').children.length, 1, 'an undecided request stays');
  }

  // ---- Signing out drops the one-use QR code and link from the owner screen.
  {
    const {signedOut} = await load('views/auth.js');
    const h = owner();
    const {show} = bindDevices();
    await show(); await tick();
    await h.$('phone-create').onclick();
    assert.equal(h.$('phone-qr').hidden, false);
    signedOut();
    assert.equal(h.$('phone-qr').hidden, true);
    assert.equal(h.$('phone-code').textContent, '');
    assert.equal(h.$('phone-address').textContent, '');
    assert.equal(h.$('phone-link').hidden, true);
    assert.equal(h.$('phone-setup').dataset.state, 'off');
    assert.equal(h.$('pair-result').textContent, '');
  }

  // ---- Phone access off: step one is current and nothing else is offered.
  {
    const h = owner({'GET /api/connect': () => ({connection: {state: 'stopped', installed: true}, public_origin: ''})});
    await bindDevices().show(); await tick();
    assert.equal(h.$('phone-setup').dataset.state, 'off');
    assert.equal(h.$('phone-create').disabled, true);
    assert.equal(h.$('phone-start').hidden, false, 'Enable is offered while access is off');
    assert.equal(h.$('phone-tunnel-note').hidden, false);
    assert.equal(h.requests('POST /api/connect/start').length, 0, 'nothing starts without a click');
    // Enabling hides the button: focus moves on to the next step instead of being dropped.
    h.route({'POST /api/connect/start': () => ({connection: {state: 'ready', installed: true}, public_origin: ORIGIN}),
      'GET /api/connect': () => ({connection: {state: 'ready', installed: true}, public_origin: ORIGIN})});
    h.$('phone-start').focus();
    await h.$('phone-start').onclick();
    assert.equal(h.$('phone-start').hidden, true);
    assert.equal(globalThis.document.activeElement, h.$('phone-create'), 'focus follows to Create QR code');
  }

  // ---- The address exists but the internet has not learned it yet: nothing is offered.
  // Measured on a real Quick Tunnel: 85 s between cloudflared saying it was connected and the
  // name first resolving. A QR code shown in that window sends the phone to a name its
  // resolver then caches as missing for up to a minute, and the page never loads at all, so
  // no wording on the phone can rescue it. The gate is here.
  {
    const message = 'Getting your phone address ready. The address exists but the internet has not learned it yet; this can take a minute.';
    const h = owner({'GET /api/connect': () => ({connection: {state: 'verifying', installed: true, error: message}, public_origin: ORIGIN})});
    await bindDevices().show(); await tick();
    assert.equal(h.$('phone-setup').dataset.state, 'off', 'not a state anything can be done from');
    assert.equal(h.$('phone-create').disabled, true, 'no QR code for an address that does not answer yet');
    assert.equal(h.$('phone-status').textContent, 'Getting your phone address ready…');
    assert.equal(h.$('phone-details').textContent, message, 'and it says how long that can take');
    assert.equal(h.$('phone-start').disabled, true, 'Enable does nothing while one is starting');
    assert.equal(h.$('phone-start').textContent, 'Connecting…');
    assert.equal(h.$('phone-stop').hidden, false, 'but it can be stopped');
  }

  // ---- Once it answers, the same address is offered as usual.
  {
    const h = owner({'GET /api/connect': () => ({connection: {state: 'ready', installed: true}, public_origin: ORIGIN})});
    await bindDevices().show(); await tick();
    assert.equal(h.$('phone-status').textContent, 'Phone access is ready');
    assert.equal(h.$('phone-create').disabled, false);
    assert.equal(h.$('phone-start').hidden, true);
    assert.equal(h.$('phone-wait').hidden, true, 'nothing to warn about by default');
    assert.equal(h.$('phone-pair-wait').hidden, true);
  }

  // ---- The internet can reach the address but this computer cannot resolve it yet. A phone on
  // this Wi-Fi asks the same resolver, so it can still be told the server does not exist. The
  // address does work, so the QR code stays; what is added is what to do if the phone balks.
  {
    const wait = "Your Wi-Fi may need up to a minute to find this address. If your phone says it can't find the server, "
      + 'wait a moment and try again, or turn off Wi-Fi on the phone to use mobile data.';
    const h = owner({'GET /api/connect': () => (
      {connection: {state: 'ready', installed: true, local_dns: 'pending'}, public_origin: ORIGIN})});
    await bindDevices().show(); await tick();
    assert.equal(h.$('phone-status').textContent, 'Phone access is ready', 'it is ready: the address answers');
    assert.equal(h.$('phone-create').disabled, false, 'and the QR code is still offered');
    assert.equal(h.$('phone-wait').hidden, false, 'but the computer says the Wi-Fi may lag');
    assert.equal(h.$('phone-wait').textContent, wait);
    assert.equal(h.$('phone-pair-wait').hidden, false, 'and so does the panel holding the QR code');
    assert.equal(h.$('phone-pair-wait').textContent, wait, 'the same words in both places');
  }

  // ---- And it goes away by itself once this computer resolves the name.
  {
    const h = owner({'GET /api/connect': () => (
      {connection: {state: 'ready', installed: true, local_dns: 'ok'}, public_origin: ORIGIN})});
    await bindDevices().show(); await tick();
    assert.equal(h.$('phone-wait').hidden, true, 'no caveat once this computer resolves it');
    assert.equal(h.$('phone-wait').textContent, '');
    assert.equal(h.$('phone-pair-wait').hidden, true);
  }

  // ---- The pending badge on Devices follows the owner's state.
  {
    const {refresh} = await load('views/workspace.js');
    const h = createHost();
    const base = {owner: true, device: 'This computer', workspace: '/w', sessions: [], agents: []};
    let pending = 2;
    h.route({'GET /api/state': () => ({...base, pending_pairs: pending})});
    await refresh();
    const badge = h.$('devices-badge');
    assert.equal(badge.hidden, false);
    assert.match(badge.text, /^2 /);
    assert.match(badge.text, /2 phones waiting for approval/);
    pending = 1;
    await refresh();
    assert.match(badge.text, /1 phone waiting for approval/);
    pending = 0;
    await refresh();
    assert.equal(badge.hidden, true);
  }

  // ---- Signed out elsewhere (revoked or idle): clear local state, say so once, no retry loop.
  {
    const {signedOut} = await load('views/auth.js');
    const {protect} = await load('dom.js');
    const h = createHost();
    store.state = {owner: false, sessions: [{id: 's1'}], agents: [], workspace: '/w'};
    h.$('sessions').replaceChildren({id: 'card-s1'});
    h.$('devices-list').replaceChildren({id: 'row'});
    signedOut();
    assert.equal(store.state, null, 'the signed-out device forgets the workspace');
    assert.deepEqual(h.$('sessions').children, []);
    assert.deepEqual(h.$('devices-list').children, []);
    assert.equal(h.$('auth').classList.contains('hidden'), false);
    assert.equal(h.$('shell').classList.contains('hidden'), true);
    assert.equal(h.$('auth-error').textContent, 'This device was signed out. Pair again.');
    // A second 401 (another request in flight) changes nothing and starts no retries.
    signedOut();
    assert.equal(h.$('auth-error').textContent, 'This device was signed out. Pair again.');
    // A 401 is already handled by the sign-in screen, so it raises no extra toast.
    h.$('toast').textContent = '';
    await protect(async () => { throw Object.assign(new Error('Pair this device to continue'), {status: 401}); })();
    assert.equal(h.$('toast').textContent, '');
  }

  Date.now = realNow;
  console.log('PASS: Devices list (text names, dates, this device), rename and revoke with confirmation, guided pairing (QR, typed phone code that approves on its sixth digit, mismatch, rejected, expired, paired), pending badge, sign-out without retries (fixtures only)');
})().catch(error => { console.error(error); process.exit(1); });
