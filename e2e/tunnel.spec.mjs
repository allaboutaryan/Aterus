// The one test that goes through a real Cloudflare Quick Tunnel. Opt-in: `npm run test:tunnel`.
// It needs the internet, and it turns phone access on, which no other test here is allowed to
// do -- that is the point. Both bugs it guards were invisible to the offline suites:
//
//   1. a trycloudflare tunnel holds Server-Sent Events back until the response closes, so the
//      phone's terminal stayed blank for about twenty seconds on every open and reload;
//   2. the computer said "Phone access is ready" and drew the QR code before the new
//      *.trycloudflare.com name existed in public DNS, so a phone that scanned it at once got
//      "server not found" and kept getting it, for up to a minute per retry.
//
// So this test measures rather than asserts shapes: how long the phone waits for its first
// output, through the tunnel, on open and on reload; and whether the public address answers
// the very moment the computer calls it ready.
//
// The tunnel and the host are stopped on the way out of every path through this file, failures
// included, and again if the runner is interrupted. Only a SIGKILL of the runner itself can
// leave either behind.
import {test, expect, devices} from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import {Host, ARTIFACTS, signIn, watch, explain, redact} from './harness.mjs';

const RESULTS = path.join(path.dirname(ARTIFACTS), 'tunnel');

// What the fix is for: the phone's first output has to arrive in about the time a local page
// takes, not in the twenty seconds a buffered stream used to cost.
const FIRST_OUTPUT_BUDGET_MS = 2_000;
const READY_TIMEOUT_MS = 300_000;
// How long this computer's own resolver is given to catch up with the address. It is not a
// gate: the address already answers from the internet by then. It is only the point past
// which the computer has to be saying so on the page.
const LOCAL_TIMEOUT_MS = 150_000;
const QUICK_TUNNEL = /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/;
const PHONES = {'iphone-webkit': 'iPhone 13', 'android-chromium': 'Pixel 7'};

// Anything still running if the runner is interrupted rather than finishing.
const live = new Set();
let leaving = false;
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    if (leaving) return;
    leaving = true;
    await Promise.all([...live].map(host => host.dispose().catch(() => {})));
    process.exit(1);
  });
}

// Turning phone access off is the one piece of cleanup that has to happen even when the page
// is in no state to be clicked, so it is asked of the host directly.
async function stopTunnel(page) {
  if (!page || page.isClosed()) return;
  await page.evaluate(() => fetch('/api/connect/stop', {method: 'POST',
    headers: {'Content-Type': 'application/json'}, body: '{}'}).then(r => r.status));
}

// Waits for the computer to call phone access ready, collecting what it said on the way so the
// test can show that it did not claim readiness from the first moment.
async function waitForReady(page) {
  const said = [];
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const status = (await page.locator('#phone-status').textContent() || '').trim();
    if (said[said.length - 1] !== status) said.push(status);
    if (status === 'Phone access is ready') return {said, at: Date.now()};
    await page.waitForTimeout(250);
  }
  throw new Error('phone access never became ready; the computer said: ' + JSON.stringify(said));
}

// Does the address answer right now, on the first try, with no retry and no patience? That is
// the whole of bug 2: if the name has not reached public DNS yet this throws, exactly as the
// phone's browser did.
async function reachable(origin) {
  const started = Date.now();
  const response = await fetch(origin + '/', {redirect: 'manual', signal: AbortSignal.timeout(15_000)});
  return {status: response.status, ms: Date.now() - started};
}

// Every refusal a page was given, by address. A console error only ever says "Failed to load
// resource", and the question is always which resource.
function refusals(page) {
  const refused = [];
  page.on('response', response => {
    if (response.status() >= 400) refused.push(response.status() + ' ' + new URL(response.url()).pathname);
  });
  return refused;
}

async function measure(label, action) {
  const started = Date.now();
  await action();
  return {[label]: Date.now() - started};
}

test('a real Quick Tunnel: ready only once the address answers, and the phone sees output at once',
  async ({browser}, testInfo) => {
    // The tunnel supplies the only public origin, and the host traces each attempt to reach it:
    // how long since the check began, what the lookup said, what the request did. No address and
    // no token, so the log can be kept beside the times.
    const host = new Host({publicUrl: null, env: {ATERUS_VERIFY_TRACE: '1'}});
    live.add(host);
    const times = {phone: PHONES[testInfo.project.name]};
    let owner = null;
    let ownerContext = null;
    let phoneContext = null;
    try {
      ownerContext = await browser.newContext({viewport: {width: 1440, height: 900}});
      owner = await ownerContext.newPage();
      // Starting the tunnel is what this test is for, so that one request is not a problem here.
      const ownerProblems = watch(owner);
      const ownerRefused = refusals(owner);
      await signIn(owner, await host.start());
      await owner.locator('#nav-devices').click();
      await expect(owner).toHaveURL(/#\/devices$/);
      await expect(owner.locator('#phone-status')).toHaveText('Phone access is off');
      await expect(owner.locator('#phone-create')).toBeDisabled();

      // ---- Bug 2: the address is not offered until this computer has answered on it.
      const startedAt = Date.now();
      await owner.locator('#phone-start').click();
      // While it is coming up there is nothing to scan and nothing that reads as ready.
      await expect(owner.locator('#phone-start')).toHaveText('Connecting…');
      await expect(owner.locator('#phone-create')).toBeDisabled();
      const ready = await waitForReady(owner);
      times.public_ready_ms = ready.at - startedAt;
      times.said = ready.said;
      expect(ready.said[0], 'it does not call itself ready from the first moment').not.toBe('Phone access is ready');
      // While the check is running the computer says what it is waiting for. The one case this
      // allows is a check that finished between two samples of the page, which can only happen
      // when there was nothing to wait for: a name already in public DNS, answering at once.
      if (times.public_ready_ms > 1_500) {
        expect(ready.said, 'the wait is explained while it lasts').toContain('Getting your phone address ready…');
      }

      // The moment it says ready, the address has to work -- first try, no retry.
      const origin = await owner.evaluate(() => fetch('/api/connect').then(r => r.json()).then(s => s.public_origin));
      expect(origin).toMatch(QUICK_TUNNEL);
      const probe = await reachable(origin);
      times.first_probe_ms = probe.ms;
      expect(probe.status, 'the public address answers the instant it is offered').toBeLessThan(500);

      // Stage two. The address answers from the internet, but a phone on this Wi-Fi asks the
      // same resolver this computer does, and that one can still be a minute behind. Readiness
      // does not wait for it; what has to happen is that the computer says so while it lasts.
      const localDns = () => owner.evaluate(
        () => fetch('/api/connect').then(r => r.json()).then(s => s.connection.local_dns));
      const localDeadline = Date.now() + LOCAL_TIMEOUT_MS;
      let localReadyAt = null;
      let sawCaveat = false;
      while (Date.now() < localDeadline) {
        if (await localDns() === 'ok') { localReadyAt = Date.now(); break; }
        if (await owner.locator('#phone-wait').isVisible()) sawCaveat = true;
        await owner.waitForTimeout(500);
      }
      times.local_ready_ms = localReadyAt === null ? null : localReadyAt - startedAt;
      times.local_caveat_shown = sawCaveat;
      if (localReadyAt === null) {
        expect(sawCaveat, 'an address this computer cannot resolve yet is said to be one').toBe(true);
      }

      await owner.locator('#phone-create').click();
      await expect(owner.locator('#phone-qr')).toBeVisible();
      const pairUrl = (await owner.locator('#phone-address').textContent() || '').trim();
      expect(pairUrl).toMatch(new RegExp('^' + origin + '/#pair='));

      // ---- The phone, on the real address, through the real tunnel.
      phoneContext = await browser.newContext({...devices[PHONES[testInfo.project.name]]});
      const phone = await phoneContext.newPage();
      const phoneProblems = watch(phone);
      const refused = refusals(phone);
      const opened = await measure('pair_page_ms', async () => {
        await phone.goto(pairUrl);
        await explain(phone, 'tunnel-pair-form-' + testInfo.project.name, phoneProblems.log, '#pair-form',
          () => expect(phone.locator('#pair-form')).toBeVisible());
      });
      Object.assign(times, opened);
      expect(phone.url(), 'the pairing code leaves the address bar').not.toContain('pair=');
      await phone.locator('#device-name').fill('Tunnel phone');
      await phone.locator('#pair-submit').click();
      await expect(phone.locator('#pair-verification')).toHaveText(/^\s*\d{3}\s*\d{3}\s*$/);
      const code = (await phone.locator('#pair-verification').textContent()).replace(/\s/g, '');

      // The six digits are still typed on the computer, by the owner, as they always were.
      const request = owner.locator('#phone-requests li', {hasText: 'Tunnel phone'});
      await expect(request).toBeVisible();
      await request.locator('input').fill(code);
      await expect(request).toBeHidden();
      await expect(owner.locator('#phone-setup')).toHaveAttribute('data-state', 'paired');
      await expect(phone.locator('#shell')).toBeVisible();

      // ---- Bug 1: through this tunnel the host asks the page to poll, and says so.
      const liveOutput = await phone.evaluate(() => fetch('/api/state').then(r => r.json()).then(s => s.live_output));
      expect(liveOutput, 'a page reached through the quick tunnel is told to poll').toBe('poll');
      expect(await owner.evaluate(() => fetch('/api/state').then(r => r.json()).then(s => s.live_output)),
        'the computer, on loopback, still streams').toBe('stream');

      // Start a session from the phone and time its first output.
      const empty = phone.locator('#empty-new');
      await (await empty.isVisible() ? empty : phone.locator('#new-session')).click();
      const dialog = phone.locator('#create-dialog');
      await expect(dialog).toBeVisible();
      await dialog.locator('label.agent-card', {hasText: 'Claude Code'}).click();
      await phone.locator('#session-title').fill('Tunnel session');
      await phone.locator('#launch-button').click();
      await expect(phone).toHaveURL(/#\/sessions\/[A-Za-z0-9_-]+$/);
      const openedAt = Date.now();
      await explain(phone, 'tunnel-first-output-' + testInfo.project.name, phoneProblems.log, '#output',
        () => expect(phone.locator('#output')).toContainText('Fixture agent ready', {timeout: 30_000}));
      times.first_output_ms = Date.now() - openedAt;

      Object.assign(times, await measure('typed_echo_ms', async () => {
        await phone.locator('#terminal-input').fill('hello tunnel');
        await phone.locator('#terminal-input').press('Enter');
        await expect(phone.locator('#output')).toContainText('You said: hello tunnel', {timeout: 30_000});
      }));

      // A reload is the other half of the symptom: it used to cost the same blank twenty seconds.
      await phone.reload();
      const reloadedAt = Date.now();
      await expect(phone.locator('#output')).toContainText('Fixture agent ready', {timeout: 30_000});
      times.output_after_reload_ms = Date.now() - reloadedAt;
      await expect(phone.locator('#output')).toContainText('You said: hello tunnel');

      // ---- What the phone waited for, now that nothing is buffered.
      expect(times.first_output_ms, 'first output on the phone, through the tunnel').toBeLessThan(FIRST_OUTPUT_BUDGET_MS);
      expect(times.output_after_reload_ms, 'output after a reload on the phone').toBeLessThan(FIRST_OUTPUT_BUDGET_MS);

      // Nothing went wrong on either page while phone access was on. Asked here, before the
      // tunnel is taken away: once it is gone, Cloudflare answers the phone's next poll with a
      // 530 of its own, which is the address being withdrawn working as it should.
      // Two refusals are expected, and nothing in the console says which address it was, so both
      // are allowed here and the addresses are checked on the line below instead. The 401s are
      // the phone before it was paired. The 404 is /favicon.ico, which Chromium asks every site
      // for whatever icon the page declares; this host serves an explicit allowlist, so it says
      // no and the browser falls back to the declared icon. That request is the browser's own,
      // so it never reaches the page's network events either.
      expect(phoneProblems.filter(text => !/\b(401|404)\b/.test(text)),
        'what the phone was refused: ' + (refused.join(', ') || 'nothing')).toEqual([]);
      // Every refusal the page itself was given, named: only the pre-pairing 401s are allowed,
      // so a 404 on anything the app asked for still fails here.
      expect(refused.filter(entry => !entry.startsWith('401 '))).toEqual([]);
      expect(ownerProblems.filter(text => text !== 'tunnel start requested' && !/\b404\b/.test(text)),
        'what the computer was refused: ' + (ownerRefused.join(', ') || 'nothing')).toEqual([]);
      expect(ownerRefused).toEqual([]);

      // Turning it off is still the owner's doing, and it takes the address with it.
      await owner.locator('#phone-stop').click();
      await expect(owner.locator('#phone-status')).toHaveText('Phone access is off');
      await expect(owner.locator('#phone-create')).toBeDisabled();
    } finally {
      fs.mkdirSync(RESULTS, {recursive: true});
      // The host's own account of the run, with the one-use owner link taken out of it.
      const log = redact(host.log);
      fs.writeFileSync(path.join(RESULTS, 'host-' + testInfo.project.name + '.log'), log);
      times.verify = log.split('\n').filter(line => line.startsWith('verify +')).length;
      fs.writeFileSync(path.join(RESULTS, 'times-' + testInfo.project.name + '.json'),
        JSON.stringify(times, null, 2));
      console.log('\n  ' + testInfo.project.name + ' (' + times.phone + '): ' + JSON.stringify(times) + '\n');
      await testInfo.attach('times', {body: JSON.stringify(times, null, 2), contentType: 'application/json'});
      await stopTunnel(owner).catch(() => {});
      await phoneContext?.close().catch(() => {});
      await ownerContext?.close().catch(() => {});
      await host.dispose();
      live.delete(host);
    }
  });
