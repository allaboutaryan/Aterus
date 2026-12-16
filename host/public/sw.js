'use strict';
// Cache only the public application shell. API responses, credentials, terminal
// transcripts and project files never enter Cache Storage.
// Cache first: the shell opens without waiting for the computer. SHELL is a digest of every
// file below (host/tests/test_sw_contract.cjs checks it), so any change to the shell makes a
// new worker with a fresh cache; the page offers the update and reloads when the user agrees.
const SHELL = 'd9ab8accada81144';
const CACHE = 'aterus-shell-v18-' + SHELL;
const PUBLIC = [
  '/', '/manifest.webmanifest', '/icon.svg', '/icon-180.png', '/icon-192.png', '/icon-512.png',
  '/css/tokens.css', '/css/base.css', '/css/components.css', '/css/views.css',
  '/js/theme.js', '/js/main.js', '/js/api.js', '/js/dom.js', '/js/store.js', '/js/pwa.js',
  '/js/router.js', '/js/attention.js', '/js/preferences.js', '/js/install.js', '/js/keys.js', '/js/status.js', '/js/agent-guide.js', '/js/connection.js', '/js/problems.js', '/js/code-field.js', '/js/install-picture.js', '/js/seal.js', '/js/keystore.js', '/js/views/attach.js', '/js/views/auth.js', '/js/views/context.js', '/js/views/create.js', '/js/views/devices.js',
  '/js/views/files.js', '/js/views/projects.js', '/js/views/push.js', '/js/views/refs.js', '/js/views/session-actions.js', '/js/views/session-list.js', '/js/views/session-tools.js', '/js/views/settings.js', '/js/views/setup.js', '/js/views/terminal.js', '/js/views/welcome.js', '/js/views/workspace.js',
  '/vendor/xterm.js', '/vendor/xterm.css',
];
// The shell is fetched a few files at a time rather than all at once. The host speaks HTTP/1.0,
// so every file needs a connection of its own, and it admits only so many from one client
// (http_server.Server.max_client_workers); a worker installing while the page is still loading
// its own modules asked for more than the host would take, and the page lost whichever module
// the host refused.
const BATCH = 4;
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(async cache => {
    for (let i = 0; i < PUBLIC.length; i += BATCH) await cache.addAll(PUBLIC.slice(i, i + BATCH));
  }));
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
