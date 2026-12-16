// The move to Cloudflare Pages leaves one hard problem behind: anyone who already opened the old
// address has its service worker installed, and a service worker answers navigations from its own
// cache. A 301 on the origin never reaches such a visitor, because nothing of theirs asks the
// origin. The only thing that can replace a service worker is another service worker, so the
// retired origin keeps serving /sw.js itself -- backend/retired-sw.js, which empties the caches,
// unregisters itself and reloads whatever is open.
//
// This drives that path in a real browser. One origin, two servers in turn on the same port: the
// site as it was, then the same address in redirect mode. The profile is kept between them, which
// is what makes the second visit a returning visitor rather than a new one.
import {test, expect, chromium} from '@playwright/test';
import {spawn} from 'node:child_process';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// Two fixed ports: the origin has to come back at the same address for the registration to apply
// to it, so a port of 0 is no use here.
const OLD_PORT = 10190;
const NEW_PORT = 10191;
const NEW_ORIGIN = `http://127.0.0.1:${NEW_PORT}`;

const serve = (port, env = {}) => spawn(process.execPath, ['backend/server.cjs'],
  {cwd: ROOT, stdio: 'ignore', env: {...process.env, PORT: String(port), ...env}});

async function answering(origin, deadline = 10_000) {
  const until = Date.now() + deadline;
  while (Date.now() < until) {
    try {
      if ((await fetch(origin + '/healthz')).ok) return true;
    } catch { /* not up yet */ }
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error(`${origin} never answered`);
}

test('a visitor who still has the old service worker ends up on the new host', async () => {
  test.slow();
  const destination = serve(NEW_PORT);
  let origin = serve(OLD_PORT);
  const profile = await mkdtemp(join(tmpdir(), 'aterus-retired-'));
  try {
    await answering(NEW_ORIGIN);
    await answering(`http://127.0.0.1:${OLD_PORT}`);

    // Visit one: the site as it was, which installs the worker and fills its cache.
    let context = await chromium.launchPersistentContext(profile, {headless: true});
    let page = await context.newPage();
    await page.goto(`http://127.0.0.1:${OLD_PORT}/`, {waitUntil: 'load'});
    const active = await page.evaluate(async () => !!(await navigator.serviceWorker.ready).active);
    const filled = await page.evaluate(() => caches.keys());
    expect(active, 'the old site installs a service worker').toBe(true);
    expect(filled.length, 'and that worker caches the shell').toBeGreaterThan(0);
    await context.close();

    // The origin is retired: same address, now a redirect, plus the one worker it still serves.
    origin.kill();
    await new Promise(resolve => origin.once('exit', resolve));
    origin = serve(OLD_PORT, {ATERUS_REDIRECT_TO: NEW_ORIGIN});
    await answering(`http://127.0.0.1:${OLD_PORT}`);

    // Visit two: the same browser, the same profile, the worker still registered.
    context = await chromium.launchPersistentContext(profile, {headless: true});
    page = await context.newPage();
    await page.goto(`http://127.0.0.1:${OLD_PORT}/`, {waitUntil: 'load'});
    await expect.poll(() => page.url(), {
      message: 'the kill-switch worker takes a returning visitor to the new host',
      timeout: 30_000,
    }).toContain(NEW_ORIGIN);
    expect(await page.evaluate(() => caches.keys()), 'the old caches are emptied').toEqual([]);
    await context.close();
  } finally {
    origin.kill();
    destination.kill();
    await rm(profile, {recursive: true, force: true});
  }
});

test('the retired origin serves the kill switch and redirects everything else', async () => {
  const origin = serve(OLD_PORT, {ATERUS_REDIRECT_TO: NEW_ORIGIN});
  try {
    await answering(`http://127.0.0.1:${OLD_PORT}`);
    const worker = await fetch(`http://127.0.0.1:${OLD_PORT}/sw.js`);
    expect(worker.status, '/sw.js is served, never redirected').toBe(200);
    expect(worker.headers.get('cache-control'), 'and never kept').toBe('no-store');
    const body = await worker.text();
    for (const needed of ['skipWaiting', 'caches.delete', 'registration.unregister']) {
      expect(body, `the worker calls ${needed}`).toContain(needed);
    }
    expect(body, 'and answers no fetch, so it cannot serve a stale page')
      .not.toContain("addEventListener('fetch'");

    const moved = await fetch(`http://127.0.0.1:${OLD_PORT}/faq.html?utm=x`, {redirect: 'manual'});
    expect(moved.status).toBe(301);
    expect(moved.headers.get('location')).toBe(NEW_ORIGIN + '/faq.html?utm=x');
  } finally {
    origin.kill();
  }
});
