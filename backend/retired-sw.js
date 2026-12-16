'use strict';
// The last service worker this origin will ever install.
//
// The website moved to Cloudflare Pages, and this origin now answers 301 to the same path
// there. That redirect does not reach anybody who already loaded the old site: they have the
// old service worker installed, and it answers navigations out of its own cache, so they would
// go on reading the old pages for as long as that cache lives. A service worker can only be
// replaced by another service worker, which is what this is.
//
// It takes over at once, empties every cache this origin made, unregisters itself, and sends
// each open page through a fresh navigation. There is no fetch handler, so from the moment it
// activates every request goes to the network and meets the redirect. The browser checks
// /sw.js on its own, which is why backend/server.cjs serves this file rather than redirecting
// it: a redirected script would never be installed, and the old worker would stay.
self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) await caches.delete(key);
    await self.registration.unregister();
    // Reload what is open. Each page is already on this origin, so its own address is what
    // the redirect answers, and the reader lands on the new site without touching anything.
    for (const client of await self.clients.matchAll({type: 'window'})) {
      if (typeof client.navigate === 'function') await client.navigate(client.url);
    }
  })());
});
