'use strict';
// Cache only the public application shell. API responses, credentials, terminal
// transcripts and project files never enter Cache Storage.
const CACHE = 'aterus-shell-v17';
const PUBLIC = [
  '/', '/manifest.webmanifest', '/icon.svg', '/icon-180.png', '/icon-192.png', '/icon-512.png',
  '/css/tokens.css', '/css/base.css', '/css/components.css', '/css/views.css',
  '/js/theme.js', '/js/main.js', '/js/api.js', '/js/dom.js', '/js/store.js', '/js/pwa.js',
  '/js/router.js', '/js/attention.js', '/js/preferences.js', '/js/keys.js', '/js/status.js', '/js/agent-guide.js', '/js/connection.js', '/js/problems.js', '/js/views/attach.js', '/js/views/auth.js', '/js/views/create.js', '/js/views/devices.js',
  '/js/views/files.js', '/js/views/session-actions.js', '/js/views/session-list.js', '/js/views/session-tools.js', '/js/views/settings.js', '/js/views/terminal.js', '/js/views/welcome.js', '/js/views/workspace.js',
  '/vendor/xterm.js', '/vendor/xterm.css',
];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(PUBLIC)));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('aterus-shell-') && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.search || !PUBLIC.includes(url.pathname)) return;
  event.respondWith(fetch(event.request).then(response => {
    if (response.ok) {
      const copy = response.clone();
      event.waitUntil(caches.open(CACHE).then(cache => cache.put(url.pathname, copy)));
    }
    return response;
  }).catch(async () => {
    const cached = await caches.match(url.pathname);
    return cached || Response.error();
  }));
});

self.addEventListener('message', event => { if(event.data?.type === 'ATERUS_ACTIVATE_UPDATE') self.skipWaiting(); });
