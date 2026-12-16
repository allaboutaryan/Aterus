'use strict';
// Cache only the public application shell. API responses, credentials, terminal
// transcripts and project files never enter Cache Storage.
// Cache first: the shell opens without waiting for the computer. SHELL is a digest of every
// file below (host/tests/test_sw_contract.cjs checks it), so any change to the shell makes a
// new worker with a fresh cache; the page offers the update and reloads when the user agrees.
const SHELL = '25a46679de0dc8c0';
const CACHE = 'aterus-shell-v18-' + SHELL;
const PUBLIC = [
  '/', '/manifest.webmanifest', '/icon.svg', '/icon-180.png', '/icon-192.png', '/icon-512.png',
  '/css/tokens.css', '/css/base.css', '/css/components.css', '/css/views.css',
  '/js/theme.js', '/js/main.js', '/js/api.js', '/js/dom.js', '/js/store.js', '/js/pwa.js',
  '/js/router.js', '/js/attention.js', '/js/preferences.js', '/js/install.js', '/js/keys.js', '/js/status.js', '/js/agent-guide.js', '/js/connection.js', '/js/problems.js', '/js/code-field.js', '/js/install-picture.js', '/js/seal.js', '/js/keystore.js', '/js/views/attach.js', '/js/views/auth.js', '/js/views/context.js', '/js/views/create.js', '/js/views/devices.js',
  '/js/views/files.js', '/js/views/projects.js', '/js/views/push.js', '/js/views/refs.js', '/js/views/session-actions.js', '/js/views/session-list.js', '/js/views/session-tools.js', '/js/views/settings.js', '/js/views/setup.js', '/js/views/terminal.js', '/js/views/welcome.js', '/js/views/workspace.js',
  '/vendor/xterm.js', '/vendor/xterm.css',
];
// ---- The signed shell.
//
// A shell served by somebody else is the weak point of any end-to-end encryption done in a web
// page: whoever serves the JavaScript can read everything it handles. So a release is signed,
// and the first time this worker installs a signed shell it writes that key down. From then on
// an update that is not signed by the same key does not install, and the shell already here
// keeps running.
//
// Be exact about what that is worth. This file is not covered by the signature it checks, and
// the browser fetches a new copy of this file from the origin on its own schedule — a worker
// cannot refuse its own replacement. Whoever serves the origin can therefore ship a sw.js with
// these checks removed. So what is enforced here is narrower than it sounds: tampering with the
// shell files is detected while THIS worker is the one running. It is not protection against
// the origin, and the origin must be one the owner controls.
//
// The other limit: the first install is trusted blindly. If that one was already tampered with,
// this pins the wrong key and protects the wrong shell. SECURITY.md says both of these too.
const SHELL_KEY = 'BLmLVOMZur22WMXtMTvoe9OVNgNqpKkGRo53Jwg98xob4ATaSa3rL7V96cs2-wDUeMUpTTXEAUIDqx17zBY6H2s';
const TRUST = 'aterus-trust';
const PINNED = '/__aterus_shell_key';

const unb64 = text => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

async function pinnedKey() {
  if (!self.caches || !self.crypto?.subtle) return null;
  const held = await (await caches.open(TRUST)).match(PINNED).catch(() => null);
  return held ? (await held.text()).trim() : null;
}

async function fetchText(path) {
  try {
    const response = await fetch(path, {cache: 'no-cache'});
    return response && response.ok ? (await response.text()) : null;
  } catch (_) {
    return null;
  }
}

async function signedBy(key, manifest, signature) {
  const point = unb64(key);
  if (point.length !== 65 || point[0] !== 4) return false;
  const verifier = await crypto.subtle.importKey('raw', point, {name: 'ECDSA', namedCurve: 'P-256'}, false, ['verify']);
  return crypto.subtle.verify({name: 'ECDSA', hash: 'SHA-256'}, verifier,
    unb64(signature), new TextEncoder().encode(manifest));
}

const digest = async bytes =>
  btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// Returns the shell's responses when it is signed and every file matches, null when this build
// carries no signature and none has ever been pinned, and throws when a signature was expected
// and did not hold up — which fails the install and leaves the running shell in place.
async function verifiedShell() {
  const pinned = await pinnedKey();
  const manifest = await fetchText('/shell.json');
  const signature = await fetchText('/shell-signature.txt');
  if (!manifest || !signature) {
    if (pinned) throw new Error('This update is not signed, and this device expects a signed shell.');
    return null;
  }
  const key = pinned || SHELL_KEY;
  if (!key) return null;
  if (!(await signedBy(key, manifest, signature))) {
    throw new Error('This update is not signed by the key this device trusts.');
  }
  const listed = JSON.parse(manifest).files || {};
  const responses = new Map();
  for (const path of PUBLIC) {
    if (!(path in listed)) throw new Error('The signed list does not cover ' + path);
    const response = await fetch(path, {cache: 'no-cache'});
    if (!response || !response.ok) throw new Error('The shell is incomplete: ' + path);
    const copy = response.clone();
    if ((await digest(await response.arrayBuffer())) !== listed[path]) {
      throw new Error('A shell file does not match what was signed: ' + path);
    }
    responses.set(path, copy);
  }
  if (!pinned) await (await caches.open(TRUST)).put(PINNED, new Response(key));
  return responses;
}

// The shell is fetched a few files at a time rather than all at once. The host speaks HTTP/1.0,
// so every file needs a connection of its own, and it admits only so many from one client
// (http_server.Server.max_client_workers); a worker installing while the page is still loading
// its own modules asked for more than the host would take, and the page lost whichever module
// the host refused.
const BATCH = 4;
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const verified = await verifiedShell();
    const cache = await caches.open(CACHE);
    // verifiedShell() already fetched every file one at a time to check it against the signed
    // list, so the signed path is well inside the host's limit. Only the unsigned path still
    // fetches here, and it goes a batch at a time.
    if (!verified) {
      for (let i = 0; i < PUBLIC.length; i += BATCH) await cache.addAll(PUBLIC.slice(i, i + BATCH));
      return;
    }
    for (const [path, response] of verified) await cache.put(path, response);
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('aterus-shell-') && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.search || !PUBLIC.includes(url.pathname)) return;
  event.respondWith(caches.open(CACHE).then(async cache => {
    const cached = await cache.match(url.pathname);
    if (cached) return cached;
    const response = await fetch(event.request);
    if (response.ok) event.waitUntil(cache.put(url.pathname, response.clone()));
    return response;
  }).catch(() => Response.error()));
});

self.addEventListener('message', event => { if(event.data?.type === 'ATERUS_ACTIVATE_UPDATE') self.skipWaiting(); });

// Push to iPhone. Every message shows a notification (iOS requires it); nothing is cached.
// Text comes only from the encrypted message, cut to a fixed length; the session id is checked
// before it goes into a link.
const SESSION_ID = /^[A-Za-z0-9_-]{1,64}$/;
const sessionOf = data => (typeof data?.session === 'string' && SESSION_ID.test(data.session) ? data.session : '');
self.addEventListener('push', event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (_) { data = {}; }
  const title = typeof data.title === 'string' && data.title ? data.title.slice(0, 80) : 'Aterus';
  const body = typeof data.body === 'string' && data.body ? data.body.slice(0, 200) : 'A session needs you.';
  const session = sessionOf(data);
  event.waitUntil(self.registration.showNotification(title, {
    body, tag: session ? 'aterus-' + session : 'aterus', icon: '/icon-192.png', data: {session},
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const session = sessionOf(event.notification.data);
  const target = session ? '/#/sessions/' + session : '/#/sessions';
  event.waitUntil(self.clients.matchAll({type: 'window', includeUncontrolled: true}).then(windows => {
    const open = windows.find(client => new URL(client.url).origin === self.location.origin);
    if (open) {
      // The page jumps once visible: openWindow and navigate are unreliable in Home Screen apps.
      open.postMessage({type: 'ATERUS_PUSH_TAP', session});
      return open.focus();
    }
    return self.clients.openWindow(target);
  }));
});
