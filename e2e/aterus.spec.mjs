// Aterus end to end: each test runs a real host on 127.0.0.1 with throwaway data and a fake
// agent. The tunnel is never started; the phone is a second browser context on the same host.
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import {audit, expect, explain, signIn, test, watch} from './harness.mjs';

// End session lives in the header on a desktop and in the ⋯ session menu on a phone.
async function endSession(page) {
  if (await page.locator('#stop-session').isVisible()) return page.locator('#stop-session').click();
  await page.locator('#session-menu-open').click();
  await page.locator('#menu-end').click();
}

test('owner first run: a guided setup, one step at a time', async ({page, host}, testInfo) => {
  const problems = watch(page);
  const owner = await host.start();
  await page.goto(owner);
  await expect(page).toHaveURL(/#\/welcome$/);
  expect(page.url(), 'the one-use owner token leaves the address bar').not.toContain('owner=');
  await expect(page.locator('#welcome-page')).toBeVisible();
  await expect(page.locator('#welcome-count')).toHaveText('Step 1 of 5');
  await expect(page.locator('.wizard-step:visible')).toHaveCount(1);
  await expect(page.locator('#welcome-back')).toBeHidden();
  await audit(page, testInfo, 'setup-1-intro');

  // Step 2: the folders agents may use, by name. The path is never on this screen.
  await page.locator('#welcome-next').click();
  await expect(page).toHaveURL(/#\/welcome\/folder$/);
  await expect(page.locator('#welcome-count')).toHaveText('Step 2 of 5');
  await expect(page.locator('#welcome-title')).toBeFocused();
  await expect(page.locator('.wizard-step:visible')).toHaveCount(1);
  await expect(page.locator('#welcome-projects li')).toHaveCount(1);
  await expect(page.locator('#welcome-folder')).not.toContainText(host.workspace);
  await audit(page, testInfo, 'setup-2-folder');

  // Step 3: the agents on this computer, with the guidance each one needs.
  await page.locator('#welcome-next').click();
  await expect(page).toHaveURL(/#\/welcome\/agent$/);
  await expect(page.locator('#welcome-agents')).toContainText('Claude Code');
  // This subtitle has the column to itself, unlike a page heading's, where buttons sit beside
  // it: capping it to a narrow strip wrapped it over three short lines on a phone.
  expect(await page.locator('#welcome-lead').evaluate(lead => getComputedStyle(lead).maxWidth),
    'the guided setup subtitle is not capped to a narrow strip').toBe('none');
  // What is ready to use is listed before what would have to be installed first.
  expect(await page.locator('#welcome-agents .guide-name').allTextContents())
    .toEqual(['Claude Code', 'Codex', 'Kiro']);
  // The install page is a link that shows where it goes, and the tab it opens is cut off from
  // this one. It is the only link in the step.
  const installLink = page.locator('#welcome-agents a');
  await expect(installLink).toHaveCount(1);
  await expect(installLink).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(installLink).toHaveAttribute('target', '_blank');
  await expect(installLink).toHaveAttribute('href', /^https:\/\//);
  expect(await installLink.textContent()).toBe(await installLink.getAttribute('href'));
  await audit(page, testInfo, 'setup-3-agent');

  // Step 4: the phone. Nothing here starts a tunnel; watch() would catch it if it did.
  await page.locator('#welcome-next').click();
  await expect(page).toHaveURL(/#\/welcome\/phone$/);
  // The pairing panel itself is on the step, not a link to it. This host was started with an
  // HTTPS address of its own, so phone access is ready without a tunnel and the step goes
  // straight to the QR code; reaching it starts nothing, which the problems check below proves.
  await expect(page.locator('#welcome-phone-host #phone-setup')).toBeVisible();
  await expect(page.locator('#phone-status')).toHaveText('Phone access is ready');
  await expect(page.locator('#phone-create')).toBeEnabled();
  // The panel's own heading and intro give way to the step's: this task is named once.
  await expect(page.locator('#phone-intro')).toBeHidden();
  await expect(page.locator('#welcome-next')).toBeHidden();
  await audit(page, testInfo, 'setup-4-phone');
  // The panel is live here, not a picture of one: the QR code is made inside the wizard.
  await page.locator('#phone-create').click();
  await expect(page.locator('#welcome-phone-host #phone-qr')).toBeVisible();

  // Each step is a real address: Back walks them, and a reload stays where it was.
  await page.locator('#welcome-back').click();
  await expect(page).toHaveURL(/#\/welcome\/agent$/);
  await page.reload();
  await expect(page).toHaveURL(/#\/welcome\/agent$/);
  await expect(page.locator('#welcome-count')).toHaveText('Step 3 of 5');

  // Step 5: what is ready, and what is not, said rather than ticked.
  await page.locator('#welcome-next').click();
  await page.locator('#welcome-skip-step').click();
  await expect(page).toHaveURL(/#\/welcome\/done$/);
  await expect(page.locator('#welcome-count')).toHaveText('Step 5 of 5');
  await expect(page.locator('#welcome-summary li')).toHaveCount(3);
  await expect(page.locator('#welcome-summary li').nth(2)).toContainText('Your phone');
  await expect(page.locator('#welcome-start')).toBeVisible();
  // Setup is over: nothing is left to skip, so the exit link goes and the primary button is
  // the only way on.
  await expect(page.locator('#welcome-skip')).toBeHidden();
  // The bar reads full on the last step. It sweeps there over 240 ms, so settle before
  // measuring (and before the screenshot): a mid-sweep frame reads about 94%.
  await expect(async () => {
    const gap = await page.evaluate(() => {
      const track = document.querySelector('.wizard-bar').getBoundingClientRect().width;
      const fill = document.querySelector('.wizard-bar-fill').getBoundingClientRect().width;
      return track - fill;
    });
    expect(gap, 'the last step shows a full progress bar').toBeLessThan(1);
  }).toPass({timeout: 2_000});
  await audit(page, testInfo, 'setup-5-done');

  // The way out is offered until the last step, and it is remembered.
  await page.locator('#welcome-back').click();
  await expect(page).toHaveURL(/#\/welcome\/phone$/);
  await page.locator('#welcome-skip').click();
  await expect(page).toHaveURL(/#\/sessions$/);
  await expect(page.locator('#sessions-title')).toBeFocused();
  await expect(page.locator('#empty')).toBeVisible();
  await audit(page, testInfo, 'sessions-empty');

  await page.reload();
  await expect(page).toHaveURL(/#\/sessions$/);
  await expect(page.locator('#welcome-page')).toBeHidden();
  expect(problems).toEqual([]);
});

test('new session: folder picker, typing, Back keeps it running, End asks first', async ({page, host}, testInfo) => {
  const problems = watch(page);
  await signIn(page, await host.start());
  await page.locator('#empty-new').click();
  const dialog = page.locator('#create-dialog');
  await expect(dialog).toBeVisible();
  await dialog.locator('label.agent-card', {hasText: 'Claude Code'}).click();

  // The picker starts at the workspace root, with no way further up, and lists its folders.
  await expect(page.locator('#folder-up')).toBeHidden();
  await expect(page.locator('#folder-list button')).toHaveText(['app', 'docs']);
  await page.locator('#folder-list button', {hasText: 'app'}).click();
  await expect(page.locator('#folder-current')).toHaveText('app');
  await page.locator('#folder-list button', {hasText: 'src'}).click();
  await expect(page.locator('#folder-current')).toHaveText('app/src');
  await page.locator('#folder-up').click();
  await expect(page.locator('#folder-current')).toHaveText('app');
  await expect(page.locator('#cwd')).toHaveValue(host.workspace + '/app');
  await page.locator('#session-title').fill('E2E session');
  await audit(page, testInfo, 'new-session');

  // Back closes the sheet, not the page under it. On Android that button navigates, so a sheet
  // that ignored it would throw away what was being filled in and leave the session list.
  await page.goBack();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/#\/sessions$/, {timeout: 5_000});
  await page.locator('#empty-new').click();
  await expect(dialog).toBeVisible();
  await dialog.locator('label.agent-card', {hasText: 'Claude Code'}).click();
  await page.locator('#session-title').fill('E2E session');

  await page.locator('#launch-button').click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/#\/sessions\/[A-Za-z0-9_-]+$/);
  const sessionUrl = page.url();
  await expect(page.locator('#session-heading')).toContainText('E2E session');
  await expect(page.locator('#output')).toContainText('Fixture agent ready');
  await page.locator('#terminal-input').fill('hello e2e');
  await page.locator('#terminal-input').press('Enter');
  await expect(page.locator('#output')).toContainText('You said: hello e2e');
  await audit(page, testInfo, 'session');

  // Back leaves the agent running, and it is still there after a reload.
  await page.locator('#close-terminal').click();
  await expect(page).toHaveURL(/#\/sessions$/);
  const row = page.locator('#sessions .session-row', {hasText: 'E2E session'});
  await expect(row).toContainText('Running');
  await audit(page, testInfo, 'sessions-running');
  await page.reload();
  await expect(row).toContainText('Running');
  await row.click();
  await expect(page).toHaveURL(sessionUrl);
  await page.locator('#terminal-input').fill('still here');
  await page.locator('#terminal-input').press('Enter');
  await expect(page.locator('#output')).toContainText('You said: still here');

  // End session asks first; Cancel keeps it running.
  await endSession(page);
  await expect(page.locator('#end-dialog')).toBeVisible();
  await audit(page, testInfo, 'end-confirm');
  await page.locator('#end-cancel').click();
  await expect(page.locator('#end-dialog')).toBeHidden();
  await endSession(page);
  await page.locator('#end-confirm').click();
  await expect(page.locator('#end-dialog')).toBeHidden();
  await expect(page.locator('#terminal-status')).toContainText(/Stopped|Finished/);
  // An ended session offers the next steps in place of the composer and keys.
  await expect(page.locator('#session-ended')).toBeVisible();
  await expect(page.locator('#session-ended-text')).toHaveText(/has (ended|finished)/);
  await expect(page.locator('#input-form')).toBeHidden();
  await expect(page.locator('#stop-session')).toBeHidden();
  await audit(page, testInfo, 'session-ended');
  await page.locator('#ended-back').click();
  await expect(page).toHaveURL(/#\/sessions$/);
  await expect(row).toContainText(/Stopped|Finished/);
  expect(problems).toEqual([]);
});

// A real Android user agent. These contexts are phones, and the app's guidance is only
// phone-shaped if it can tell: Chromium's own agent would have the page give desktop advice.
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';

test('phone pairing: QR code, 6-digit code, approve, paired, revoke, signed out', async ({page, host, browser}, testInfo) => {
  const problems = watch(page);
  await signIn(page, await host.start());
  await page.locator('#nav-devices').click();
  await expect(page).toHaveURL(/#\/devices$/);
  await audit(page, testInfo, 'devices');
  await page.locator('#phone-create').click();
  await expect(page.locator('#phone-qr')).toBeVisible();
  const pairUrl = (await page.locator('#phone-address').textContent()).trim();
  expect(pairUrl).toMatch(/^https:\/\/phone\.example\.invalid\/#pair=/);
  await audit(page, testInfo, 'devices-qr');

  // The phone opens the same link (on this host, since the tunnel is never started).
  const phoneContext = await browser.newContext({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true,
    userAgent: ANDROID, colorScheme: testInfo.project.use.colorScheme});
  try {
  const phone = await phoneContext.newPage();
  const phoneProblems = watch(phone);
  await phone.goto(host.base + '/' + new URL(pairUrl).hash);
  await explain(phone, 'pair-form-' + testInfo.project.name, phoneProblems.log, '#pair-form',
    () => expect(phone.locator('#pair-form')).toBeVisible());
  expect(phone.url(), 'the pairing code leaves the address bar').not.toContain('pair=');
  await phone.locator('#device-name').fill('E2E phone');
  await phone.locator('#pair-submit').click();
  await expect(phone.locator('#pair-verification')).toHaveText(/^\s*\d{3}\s*\d{3}\s*$/);
  const code = (await phone.locator('#pair-verification').textContent()).replace(/\s/g, '');
  await audit(phone, testInfo, 'phone-code');

  // The computer asks for the code shown on the phone.
  const request = page.locator('#phone-requests li', {hasText: 'E2E phone'});
  await expect(request).toBeVisible();
  await audit(page, testInfo, 'devices-request');

  // A wrong code is a mistyped digit, not a dead end. The computer says so and counts the try
  // against the three it allows, the field empties itself and keeps the cursor, and the request
  // stays on screen to try again. Guessing is what the counting is for: six digits, three tries.
  const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, '0');
  await request.locator('input').fill(wrong);
  await expect(request.locator('.phone-error')).toHaveText('That code does not match the phone. 2 tries left.');
  await expect(request.locator('input')).toHaveValue('', {timeout: 5_000});
  await expect(request.locator('input')).toBeFocused();
  await expect(request, 'a wrong try leaves the request there to try again').toBeVisible();
  await expect(page.locator('#phone-setup')).toHaveAttribute('data-state', 'approve');

  await request.locator('input').fill(code);
  // The sixth digit approves by itself: nothing is pressed here, and the row goes once it has.
  await expect(request).toBeHidden();
  await expect(page.locator('#phone-setup')).toHaveAttribute('data-state', 'paired');
  await expect(phone).toHaveURL(/#\/sessions$/);
  await expect(phone.locator('#shell')).toBeVisible();
  // P3: the paired phone is told what is left to do, once. Alerts are not offered yet: with
  // nothing running there is nothing to be alerted about.
  await expect(phone.locator('#setup-card')).toBeVisible();
  await expect(phone.locator('#setup-steps li')).toHaveText([/Add Aterus to your Home Screen/, /Start a session/]);
  await phone.locator('#setup-steps button', {hasText: 'How'}).click();
  // A phone gets its own phone's words, and beside them a picture of the control they name,
  // drawn where this browser keeps it. Desktop advice here would be advice for nobody.
  await expect(phone.locator('#setup-note')).toContainText('open your browser menu \u2014 the three dots at the top right \u2014 and tap Install app');
  await expect(phone.locator('#setup-picture .install-caption'))
    .toHaveText('Your browser keeps its menu at the top right.');
  await expect(phone.locator('#setup-picture .install-phone')).toHaveClass(/top/);
  await audit(phone, testInfo, 'phone-paired');
  await phone.locator('#setup-dismiss').click();
  await expect(phone.locator('#setup-card')).toBeHidden();
  await phone.reload();
  await expect(phone.locator('#shell')).toBeVisible();
  await expect(phone.locator('#setup-card')).toBeHidden({timeout: 10_000});

  const device = page.locator('#devices-list li', {hasText: 'E2E phone'});
  await expect(device).toBeVisible();
  await device.getByRole('button', {name: 'Revoke access for E2E phone'}).click();
  await expect(page.locator('#revoke-dialog')).toBeVisible();
  await audit(page, testInfo, 'revoke-confirm');
  await page.locator('#revoke-confirm').click();
  await expect(device).toBeHidden();

  // The revoked phone is signed out on its next request (about 15 seconds at most).
  await expect(phone.locator('#auth-error')).toHaveText('This device was signed out. Pair again.', {timeout: 30_000});
  await expect(phone.locator('#shell')).toBeHidden();
  await audit(phone, testInfo, 'phone-signed-out');
  // The wrong code typed above is refused with a 400, and a browser logs every 400 it sees.
  // That one is pinned by count, so anything else still fails this check.
  const refused = problems.filter(text => /400 \(Bad Request\)/.test(text));
  expect(refused, 'the only refused request is the wrong code, typed on purpose').toHaveLength(1);
  expect(problems.filter(text => !/400 \(Bad Request\)/.test(text))).toEqual([]);
  // A revoked device's last requests are refused (401); nothing else may fail.
  expect(phoneProblems.filter(text => !/401 \(Unauthorized\)/.test(text))).toEqual([]);
  } finally {
    await phoneContext.close();
  }
});

test('a host that accepts the poll and never answers does not leave the page saying Online', async ({page, host}) => {
  const problems = watch(page);
  await signIn(page, await host.start());
  await expect(page.locator('#connection-state')).toHaveText('Online');
  await page.bringToFront();
  const before = problems.length;

  // Take the host away and leave a socket listening in its place: it accepts the connection and
  // then answers nothing, which is what a tunnel still standing in front of a computer that has
  // gone will do. The poll connects, sends, and nothing ever comes back.
  const {port} = host;
  await host.stop();
  const held = [];
  const stall = net.createServer(socket => held.push(socket));
  await new Promise((resolve, reject) => {
    stall.once('error', reject);
    stall.listen(port, '127.0.0.1', resolve);
  });
  try {
    // It must say so rather than going on claiming the host is there.
    await expect(page.locator('#connection-banner')).toBeVisible({timeout: 20_000});
    await expect(page.locator('#connection-state')).toHaveText(/Reconnecting|Offline/);

    // And it must keep trying. A poll with no deadline would still be waiting on the first of
    // these connections, with no further check ever scheduled, so a second one is the proof
    // that the deadline ended the first and the loop carried on.
    await expect.poll(() => held.length, {timeout: 40_000}).toBeGreaterThan(1);
    await expect(page.locator('#connection-state')).not.toHaveText('Online');
  } finally {
    for (const socket of held) socket.destroy();
    await new Promise(resolve => stall.close(resolve));
  }
  // Those polls were meant to fail; nothing else may have gone wrong.
  problems.splice(before);
  expect(problems).toEqual([]);
});

test('reconnects after the host restarts on the computer', async ({page, host}, testInfo) => {
  const problems = watch(page);
  await signIn(page, await host.start());
  await expect(page.locator('#connection-state')).toHaveText('Online');

  const before = problems.length;
  // The app drops to a 30 s heartbeat while the page is hidden (HIDDEN_MS), which was exactly
  // the budget this assertion allowed: a hidden page noticed the outage at 30.2 s and failed by
  // ~300 ms, about once a suite. Keep the page in front so the 4 s cadence is the one under
  // test, and wait for the poll that actually discovers the outage rather than for a deadline
  // of our own — once that poll has failed, the banner is one render away, and that promptness
  // is the real contract. A loaded machine now delays this test instead of failing it.
  await page.bringToFront();
  expect(await page.evaluate(() => document.visibilityState),
    'the host-down banner follows the 4 s poll, which only runs while the page is visible').toBe('visible');
  const lostPoll = page.waitForEvent('requestfailed', {
    predicate: request => new URL(request.url()).pathname === '/api/state',
    timeout: 15_000,
  });
  await host.stop();
  await lostPoll;
  await expect(page.locator('#connection-banner')).toBeVisible({timeout: 5_000});
  await expect(page.locator('#connection-message')).toContainText("Can't reach Aterus on your computer");
  await expect(page.locator('#connection-state')).toHaveText(/Reconnecting|Offline/);
  await audit(page, testInfo, 'reconnecting');

  await host.start();
  const down = problems.splice(before);  // what failed while the host was down
  // Retry is offered only while reconnecting; the automatic retry may already have succeeded.
  const retry = page.locator('#connection-retry');
  // It can disappear between the check and the click; the assertions below cover both paths.
  if (await retry.isVisible()) await retry.click({timeout: 3_000}).catch(error => { if (!/Timeout/.test(error.message)) throw error; });
  await expect(page.locator('#connection-message')).toHaveText('Aterus restarted on your computer. Sessions that were running have stopped.', {timeout: 30_000});
  await expect(page.locator('#connection-state')).toHaveText('Online');
  await audit(page, testInfo, 'host-restarted');
  await page.locator('#connection-dismiss').click();
  await expect(page.locator('#connection-banner')).toBeHidden();
  // While the host was down, requests could not connect; nothing else may fail, then or after.
  expect(down.filter(text => !/net::ERR_(CONNECTION_REFUSED|EMPTY_RESPONSE|CONNECTION_RESET)\b/.test(text))).toEqual([]);
  expect(problems).toEqual([]);
});

test('reloading while the computer is off says so, then recovers without pairing again', async ({page, host}, testInfo) => {
  const problems = watch(page);
  await signIn(page, await host.start());
  // The cached shell is what an installed phone app opens when the computer does not answer.
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await expect(page.locator('#sessions-title')).toBeVisible();

  const before = problems.length;
  await host.stop();
  await page.reload();
  await expect(page.locator('#unreachable')).toBeVisible();
  await expect(page.locator('#unreachable-title')).toHaveText("Can't reach your computer");
  await expect(page.locator('#unreachable-detail')).toContainText('Nothing is lost');
  await expect(page.locator('#auth')).toBeHidden();  // still paired: never the pairing form
  await expect(page.locator('#unreachable-status')).toContainText('Trying again in');
  await audit(page, testInfo, 'unreachable');

  await host.start();
  await page.locator('#unreachable-retry').click();
  await expect(page.locator('#unreachable')).toBeHidden({timeout: 15_000});
  await expect(page.locator('#sessions-title')).toBeVisible();
  const down = problems.splice(before);
  expect(down.filter(text => !/net::ERR_(CONNECTION_REFUSED|EMPTY_RESPONSE|CONNECTION_RESET|FAILED)\b/.test(text))).toEqual([]);
  expect(problems).toEqual([]);
});

test('sign-in hint: an agent sign-in error offers Sign in', async ({page, host}, testInfo) => {
  const problems = watch(page);
  await signIn(page, await host.start());
  await page.locator('#empty-new').click();
  await page.locator('#create-dialog label.agent-card', {hasText: 'Claude Code'}).click();
  await page.locator('#session-title').fill('Needs sign-in');
  await page.locator('#launch-button').click();
  await expect(page.locator('#output')).toContainText('Fixture agent ready');
  await expect(page.locator('#session-problem')).toBeHidden();

  await page.locator('#terminal-input').fill('trigger');
  await page.locator('#terminal-input').press('Enter');
  await expect(page.locator('#session-problem')).toBeVisible();
  await expect(page.locator('#session-problem-text')).toHaveText('Claude Code needs you to sign in.');
  await expect(page.locator('#session-problem-action')).toHaveText('Sign in to Claude Code');
  await audit(page, testInfo, 'sign-in-hint');

  // Sign in opens a separate sign-in session on the computer; the first one keeps running.
  const before = page.url();
  await page.locator('#session-problem-action').click();
  await expect(page).not.toHaveURL(before);
  await expect(page).toHaveURL(/#\/sessions\/[A-Za-z0-9_-]+$/);
  await expect(page.locator('#session-heading')).not.toHaveText('Needs sign-in');
  await expect(page.locator('#session-problem')).toBeHidden();
  await expect(page.locator('#terminal-agent')).toHaveText('CLAUDE CODE · SIGN-IN');

  // Once the sign-in session ends, it leads back to the session that needed it.
  await endSession(page);
  await page.locator('#end-confirm').click();
  await expect(page.locator('#ended-return')).toHaveText('Back to “Needs sign-in”');
  await expect(page.locator('#ended-again')).toBeHidden();
  await audit(page, testInfo, 'sign-in-ended');
  await page.locator('#ended-return').click();
  await expect(page.locator('#session-heading')).toHaveText('Needs sign-in');
  await expect(page.locator('#input-form')).toBeVisible();
  await page.locator('#close-terminal').click();
  await expect(page.locator('#sessions .session-row')).toHaveCount(2);
  await expect(page.locator('#sessions .session-row', {hasText: 'Needs sign-in'})).toContainText('Running');
  expect(problems).toEqual([]);
});

test('phone terminal: one-row header, two-row keys, menu, text size, copy text, multi-line message', async ({page, host}, testInfo) => {
  const problems = watch(page);
  await signIn(page, await host.start());
  await page.locator('#empty-new').click();
  await page.locator('#create-dialog label.agent-card', {hasText: 'Claude Code'}).click();
  await page.locator('#session-title').fill('A session title long enough to need truncating on a phone');
  await page.locator('#launch-button').click();
  await expect(page.locator('#output')).toContainText('Fixture agent ready');
  const width = page.viewportSize().width;
  const phone = width <= 640;

  // The key bar: two rows of six, every key at least 44 px and on screen.
  const keys = page.locator('#terminal-keys .key-row button');
  await expect(keys).toHaveCount(12);
  await expect(page.locator('#terminal-keys .key-row').first().locator('button')).toHaveText(['Esc', 'Tab', '⇧Tab', '↑', '↓', 'Enter']);
  for (const box of await keys.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()))) {
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.right).toBeLessThanOrEqual(width);
  }
  if (phone) {
    // One header row; the terminal starts high on the screen and the F6 helper is gone.
    const header = await page.locator('.session-header').boundingBox();
    expect(header.height).toBeLessThanOrEqual(64);
    await expect(page.locator('#stop-session')).toBeHidden();
    await expect(page.locator('.terminal-tabs')).toBeHidden();
    await expect(page.locator('#terminal-help')).toBeHidden();
    const output = await page.locator('#output').boundingBox();
    expect(output.y).toBeLessThan(180);
  }
  await audit(page, testInfo, 'phone-terminal');

  // ⋯ more keys: the sheet holds 1↵ 2↵ 3↵, Ctrl+D, Ctrl+Z, PgUp, PgDn, / and Handoff.
  await page.locator('#terminal-keys button', {hasText: '⋯'}).click();
  await expect(page.locator('#keys-dialog')).toBeVisible();
  await expect(page.locator('#more-keys button')).toHaveText(['1 ↵', '2 ↵', '3 ↵', 'Ctrl+D', 'Ctrl+Z', 'PgUp', 'PgDn', '/']);
  await audit(page, testInfo, 'more-keys');
  await page.locator('#keys-close').click();

  // The session menu: text size changes the terminal at once.
  await page.locator('#session-menu-open').click();
  await expect(page.locator('#session-menu')).toBeVisible();
  await audit(page, testInfo, 'session-menu');
  const before = await page.locator('#font-size-value').textContent();
  await page.locator('#font-larger').click();
  await expect(page.locator('#font-size-value')).not.toHaveText(before);
  await page.locator('#session-menu-close').click();

  // A message on two lines arrives as one (this agent has no bracketed paste, so it is joined).
  const field = page.locator('#terminal-input');
  await field.fill('first line');
  await field.press('Shift+Enter');
  await field.type('second line');
  await expect(field).toHaveValue('first line\nsecond line');
  const oneLine = (await field.boundingBox()).height;
  await field.press('Enter');
  await expect(page.locator('#output')).toContainText('You said: first line second line');
  await expect(field).toHaveValue('');
  expect((await field.boundingBox()).height).toBeLessThanOrEqual(oneLine);

  // Copy text: the terminal's lines as plain text.
  await page.locator('#session-menu-open').click();
  await page.locator('#menu-copy').click();
  await expect(page.locator('#copy-dialog')).toBeVisible();
  await expect(page.locator('#copy-text')).toHaveValue(/You said: first line second line/);
  await audit(page, testInfo, 'copy-text');
  await page.locator('#copy-close').click();
  await expect(page.locator('#copy-dialog')).toBeHidden();

  // Settings shows the size chosen in the session.
  const chosen = (await page.locator('#font-size-value').textContent()).replace(' px', '');
  await page.evaluate(() => { location.hash = '#/settings'; });
  await expect(page.locator('#terminal-font-size')).toHaveValue(chosen);
  expect(problems).toEqual([]);
});

test('sessions at a glance: needs you, rename, files insert path, archive, delete', async ({page, host}, testInfo) => {
  const problems = watch(page);
  fs.writeFileSync(path.join(host.workspace, 'notes.txt'), 'hello from a project file\n');
  await signIn(page, await host.start());
  await page.locator('#empty-new').click();
  await page.locator('#create-dialog label.agent-card', {hasText: 'Codex'}).click();
  await page.locator('#session-title').fill('Approve deploy');
  await page.locator('#launch-button').click();
  await expect(page.locator('#output')).toContainText('Fixture agent ready');

  // The agent asks a verified approval question: the session needs you, in words and signals.
  await page.locator('#terminal-input').fill('ask');
  await page.locator('#terminal-input').press('Enter');
  await expect(page.locator('#output')).toContainText('Would you like to run the following command?');
  await page.locator('#close-terminal').click();
  const waiting = page.locator('#group-attention .session-row', {hasText: 'Approve deploy'});
  await expect(waiting).toContainText('Needs you', {timeout: 10_000});
  await expect(page).toHaveTitle(/^\(1\) /);
  await expect(page.locator('#sessions-dot')).toBeVisible();
  await expect(page.locator('#attention-announce')).toHaveText('Approve deploy needs you.');
  await audit(page, testInfo, 'sessions-needs-you');

  // P2: opening a waiting session puts that question's own choices under the thumb, with the
  // first one already focused, instead of a terminal to read and a key bar to decode.
  await waiting.click();
  await expect(page.locator('#answer-bar')).toBeVisible();
  await expect(page.locator('#answer-options button')).toHaveText(['Yes', "Yes, don't ask again", 'No']);
  await expect(page.locator('#answer-options button').first()).toBeFocused();
  await audit(page, testInfo, 'session-answer-bar');
  await page.locator('#answer-options button').first().click();
  await expect(page.locator('#answer-sent')).toHaveText('Sent. Waiting for the agent\u2026');
  // Codex applies that shortcut as it arrives, with no Enter: the question is answered, so the
  // bar goes and the composer is the way back in.
  await expect(page.locator('#answer-bar')).toBeHidden({timeout: 10_000});

  // That shortcut went without an Enter, so it still sits in front of the next line the agent
  // reads: this one flushes it, and the one after it asks the question again.
  await page.locator('#terminal-input').fill('ask');
  await page.locator('#terminal-input').press('Enter');
  await expect(page.locator('#output')).toContainText('You said: yask');
  await page.locator('#terminal-input').fill('ask');
  await page.locator('#terminal-input').press('Enter');
  await expect(page.locator('#answer-bar')).toBeVisible({timeout: 10_000});

  // Answering in words clears it too, the moment the answer goes rather than at the next
  // refresh: a bar left on screen after an answer invites a second tap, and that tap would
  // send a stray key into whatever the agent has moved on to.
  await page.locator('#terminal-input').fill('y');
  const answered = Date.now();
  await page.locator('#terminal-input').press('Enter');
  await expect(page.locator('#answer-bar')).toBeHidden({timeout: 10_000});
  expect(Date.now() - answered, 'the bar goes with the answer, not at the next refresh').toBeLessThan(1000);
  await expect(page.locator('#output')).toContainText('You said: y');

  // Rename from the ⋯ menu.
  await page.locator('#session-menu-open').click();
  await page.locator('#menu-rename').click();
  await expect(page.locator('#session-rename-dialog')).toBeVisible();
  await audit(page, testInfo, 'rename-session');
  await page.locator('#session-rename-input').fill('Deploy checked');
  await page.locator('#session-rename-save').click();
  await expect(page.locator('#session-heading')).toHaveText('Deploy checked');

  // Files: a named preview, links named for their file, and the path into the message box.
  await page.locator('#session-menu-open').click();
  await page.locator('#menu-files').click();
  const file = page.locator('#file-list .project-file', {hasText: 'notes.txt'});
  await file.locator('button.file-name').click();
  await expect(page.locator('#file-preview-name')).toContainText('notes.txt');
  await expect(page.locator('#file-preview')).toHaveAttribute('aria-label', 'Preview of notes.txt');
  await expect(page.locator('#file-preview')).toContainText('hello from a project file');
  await expect(file.getByRole('link', {name: 'Download notes.txt'})).toBeVisible();
  for (const box of await file.locator('a, button.file-action').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()))) {
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  await audit(page, testInfo, 'files-preview');
  await file.getByRole('button', {name: 'Insert path notes.txt into message'}).click();
  await expect(page.locator('#terminal-input')).toHaveValue('notes.txt ');
  await expect(page.locator('#terminal-input')).toBeFocused();
  await page.locator('#terminal-input').fill('');

  // End it, archive it from the ended card, then the owner deletes it.
  await endSession(page);
  await page.locator('#end-confirm').click();
  await expect(page.locator('#ended-archive')).toBeVisible();
  await page.locator('#ended-archive').click();
  await expect(page).toHaveURL(/#\/sessions$/);
  await expect(page.locator('#sessions-archived')).toHaveText('Archived (1)', {timeout: 10_000});
  await expect(page).not.toHaveTitle(/^\(/);
  await page.locator('#sessions-archived').click();
  await expect(page.locator('#archived-dialog')).toBeVisible();
  await audit(page, testInfo, 'archived');
  await page.getByRole('button', {name: 'Delete Deploy checked'}).click();
  await expect(page.locator('#delete-dialog')).toBeVisible();
  await audit(page, testInfo, 'delete-confirm');
  await page.locator('#delete-confirm').click();
  await expect(page.locator('#archived-empty')).toBeVisible();
  await page.locator('#archived-close').click();
  await expect(page.locator('#sessions-archived')).toBeHidden({timeout: 10_000});
  expect(fs.readFileSync(path.join(host.workspace, 'notes.txt'), 'utf8'), 'project files are never touched').toContain('hello');
  expect(problems).toEqual([]);
});

test('file references: + File browses, searches and inserts a path; key-like names never listed', async ({page, host}, testInfo) => {
  const problems = watch(page);
  fs.writeFileSync(path.join(host.workspace, 'app/src/index.ts'), 'export {};\n');
  fs.writeFileSync(path.join(host.workspace, 'server.pem'), 'not a real key\n');
  await signIn(page, await host.start());
  await page.locator('#empty-new').click();
  await page.locator('#create-dialog label.agent-card', {hasText: 'Codex'}).click();
  await page.locator('#session-title').fill('Read a file');
  await page.locator('#launch-button').click();
  await expect(page.locator('#output')).toContainText('Fixture agent ready');

  await page.locator('#terminal-input').fill('look at ');
  await page.locator('#ref-open').click();
  const sheet = page.locator('#refs-dialog');
  await expect(sheet).toBeVisible();
  await expect(page.locator('#refs-path')).toHaveText('Session folder');
  await expect(sheet.getByRole('button', {name: 'Insert server.pem'})).toHaveCount(0);
  for (const box of await sheet.locator('.ref-entry').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()))) {
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  await audit(page, testInfo, 'refs-browse');
  await sheet.getByRole('button', {name: 'Open folder app'}).click();
  await sheet.getByRole('button', {name: 'Open folder src'}).click();
  await expect(page.locator('#refs-path')).toHaveText('app/src');
  await sheet.getByRole('button', {name: 'Insert app/src/index.ts'}).click();
  await expect(sheet).toBeHidden();
  await expect(page.locator('#terminal-input')).toHaveValue('look at app/src/index.ts ');
  await expect(page.locator('#terminal-input')).toBeFocused();
  await page.locator('#terminal-input').press('Enter');
  await expect(page.locator('#output')).toContainText('You said: look at app/src/index.ts');

  // Search: a match by part of its path; a key-like name is not found.
  await page.locator('#ref-open').click();
  await page.locator('#refs-search').fill('pem');
  await expect(page.locator('#refs-status')).toHaveText('No matches.');
  await page.locator('#refs-search').fill('index');
  await expect(sheet.getByRole('button', {name: 'Insert app/src/index.ts'})).toBeVisible();
  await audit(page, testInfo, 'refs-search');
  await page.locator('#refs-close').click();
  await expect(sheet).toBeHidden();
  await expect(page.locator('#ref-open')).toBeFocused();
  expect(problems).toEqual([]);
});

test('question signals: switched on per agent by the owner, a signal marks the session Needs you', async ({page, host}, testInfo) => {
  const problems = watch(page);
  await signIn(page, await host.start());
  await page.goto(page.url().replace(/#.*$/, '#/settings'));
  const signals = page.locator('#signal-settings');
  await expect(signals).toBeVisible();
  await page.locator('#signal-codex').check();
  await expect(page.locator('#signals-status')).toHaveText('Codex: on for sessions you start from now.');
  await page.locator('#signal-claude').check();
  await expect(page.locator('#signals-status')).toHaveText('Claude Code: on for sessions you start from now.');
  await audit(page, testInfo, 'question-signals');

  for (const [agent, title] of [['Codex', 'Signal from Codex'], ['Claude Code', 'Hook from Claude']]) {
    await page.goto(page.url().replace(/#.*$/, '#/sessions'));
    await page.locator('#new-session').click();
    await page.locator('#create-dialog label.agent-card', {hasText: agent}).click();
    await page.locator('#session-title').fill(title);
    await page.locator('#launch-button').click();
    await expect(page.locator('#output')).toContainText('Fixture agent ready');
    await page.locator('#terminal-input').fill('signal');
    await page.locator('#terminal-input').press('Enter');
    await expect(page.locator('#output')).toContainText('Waiting for your answer.');
    await page.locator('#close-terminal').click();
    // No approval wording was printed: only the signal marks it.
    await expect(page.locator('#group-attention .session-row', {hasText: title})).toContainText('Needs you', {timeout: 10_000});
    const waiting = await page.evaluate(() => fetch('/api/attention').then(response => response.json()));
    expect(waiting.sessions.map(item => item.kind)).toContain('question');
  }
  expect(problems).toEqual([]);
});

// A browser push subscription without a push service: the page's PushManager is replaced by a
// stub that hands out a fixed FCM-style endpoint with a real P-256 key, so the host checks and
// encrypts as usual. The e2e host records alerts instead of sending them.
function fakePushManager({endpoint, p256dh, auth}) {
  let current = null;
  // Headless Chromium reports Notification.permission as "denied" even when granted; stand in
  // for the prompt too, and count how often the page asks.
  let permission = 'default';
  window.__permissionAsks = 0;
  Object.defineProperty(Notification, 'permission', {get: () => permission, configurable: true});
  Notification.requestPermission = async () => { window.__permissionAsks += 1; permission = 'granted'; return permission; };
  PushManager.prototype.getSubscription = async function () { return current; };
  PushManager.prototype.subscribe = async function (options) {
    current = {
      endpoint, options: {applicationServerKey: options.applicationServerKey},
      toJSON: () => ({endpoint, keys: {p256dh, auth}}),
      unsubscribe: async () => { current = null; return true; },
    };
    return current;
  };
}

test('notifications: turned on with a tap, a question sends one alert, the worker shows it', async ({page, host, context}, testInfo) => {
  const problems = watch(page);
  const jwk = crypto.generateKeyPairSync('ec', {namedCurve: 'prime256v1'}).publicKey.export({format: 'jwk'});
  const p256dh = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('base64url');
  const endpoint = 'https://fcm.googleapis.com/fcm/send/aterus-e2e';
  await page.addInitScript(fakePushManager, {endpoint, p256dh, auth: crypto.randomBytes(16).toString('base64url')});
  const owner = await host.start();
  await context.grantPermissions(['notifications'], {origin: host.base});
  await signIn(page, owner);
  await page.goto(page.url().replace(/#.*$/, '#/settings'));
  if (!(await page.evaluate(() => fetch('/api/push').then(r => r.json()))).available) {
    // A Python without cryptography (a source install): push is off and Settings says why.
    await expect(page.locator('#push-status')).toContainText('cryptography');
    await expect(page.locator('#push-enable')).toBeHidden();
    test.skip(true, 'run with ATERUS_E2E_PYTHON set to a Python that has host/requirements-push.txt');
  }
  await expect(page.locator('#push-status')).toHaveText('Off.');
  await expect(page.locator('#push-options')).toBeHidden();
  expect(await page.evaluate(() => window.__permissionAsks)).toBe(0);
  await page.locator('#push-enable').click();
  await expect(page.locator('#push-status')).toHaveText(/^On\./);
  expect(await page.evaluate(() => window.__permissionAsks)).toBe(1);
  await page.locator('#push-show-text').check();
  await page.locator('#push-quiet').check();
  await expect(page.locator('#push-quiet-times')).toBeVisible();
  await audit(page, testInfo, 'notifications');
  // Quiet hours would hold the alert back at night: turn them off for the rest of the test.
  await page.locator('#push-quiet').uncheck();
  await expect.poll(async () => (await page.evaluate(() => fetch('/api/push').then(r => r.json()))).quiet_start).toBeNull();
  await page.locator('#signal-codex').check();

  await page.goto(page.url().replace(/#.*$/, '#/sessions'));
  await page.locator('#new-session').click();
  await page.locator('#create-dialog label.agent-card', {hasText: 'Codex'}).click();
  await page.locator('#session-title').fill('Push from Codex');
  await page.locator('#launch-button').click();
  await expect(page.locator('#output')).toContainText('Fixture agent ready');
  await page.locator('#terminal-input').fill('signal');
  await page.locator('#terminal-input').press('Enter');
  await expect(page.locator('#output')).toContainText('Waiting for your answer.');
  await expect.poll(() => host.pushes().length, {timeout: 10_000}).toBe(1);
  expect(host.pushes()[0]).toEqual({host: 'fcm.googleapis.com', bytes: expect.any(Number), urgency: 'high', ttl: '3600', topic: true, vapid: true});
  // The same question again is not a new alert.
  await page.locator('#terminal-input').fill('signal');
  await page.locator('#terminal-input').press('Enter');
  await page.waitForTimeout(1000);
  expect(host.pushes().length).toBe(1);

  // The service worker shows what a push service delivers (the browser decrypts first).
  // Headless Chromium draws no notifications, so the worker's call is recorded instead.
  const worker = context.serviceWorkers().find(item => item.url().startsWith(host.base)) || await context.waitForEvent('serviceworker');
  await worker.evaluate(() => {
    self.__shown = [];
    self.registration.showNotification = async (title, options) => { self.__shown.push([title, options.body, options.tag]); };
  });
  const cdp = await context.newCDPSession(page);
  const registration = new Promise(resolve => cdp.on('ServiceWorker.workerRegistrationUpdated', ({registrations}) => {
    const found = registrations.find(item => item.scopeURL.startsWith(host.base) && !item.isDeleted);
    if (found) resolve(found.registrationId);
  }));
  await cdp.send('ServiceWorker.enable');
  const message = {v: 1, kind: 'question', title: 'Codex needs you', body: 'Push from Codex is waiting for your answer.', session: 'abc123'};
  await cdp.send('ServiceWorker.deliverPushMessage', {origin: host.base, registrationId: await registration, data: JSON.stringify(message)});
  await expect.poll(() => worker.evaluate(() => self.__shown), {timeout: 10_000})
    .toEqual([['Codex needs you', 'Push from Codex is waiting for your answer.', 'aterus-abc123']]);

  // Turning off removes the subscription on both sides.
  await page.goto(page.url().replace(/#.*$/, '#/settings'));
  await page.locator('#push-disable').click();
  await expect(page.locator('#push-status')).toHaveText('Off.');
  expect((await page.evaluate(() => fetch('/api/push').then(r => r.json()))).subscribed).toBe(false);
  expect(problems).toEqual([]);
});

test('continue laptop sessions: earlier sessions by time or name, a copy when recently used, one Aterus session each', async ({page, host}, testInfo) => {
  const problems = watch(page);
  // Fixture stores in the host's throwaway HOME, in each agent's own layout. Nothing real is read.
  const folder = host.workspace + '/app';
  const OLD = '11111111-1111-4111-8111-111111111111';
  const RECENT = '22222222-2222-4222-8222-222222222222';
  const CODEX = '33333333-3333-4333-8333-333333333333';
  const claude = path.join(host.dir, 'home', '.claude', 'projects', folder.replace(/[^A-Za-z0-9]/g, '-'));
  fs.mkdirSync(claude, {recursive: true});
  for (const [id, hoursAgo] of [[OLD, 72], [RECENT, 1]]) {
    const file = path.join(claude, id + '.jsonl');
    fs.writeFileSync(file, '{"type":"user","message":"private words never shown"}\n');
    const when = new Date(Date.now() - hoursAgo * 3600_000);
    fs.utimesSync(file, when, when);
  }
  const codex = path.join(host.dir, 'home', '.codex');
  fs.mkdirSync(path.join(codex, 'sessions', '2026', '12', '01'), {recursive: true});
  const rollout = path.join(codex, 'sessions', '2026', '12', '01', 'rollout-2026-12-01T10-00-00-' + CODEX + '.jsonl');
  fs.writeFileSync(rollout, JSON.stringify({type: 'session_meta', payload: {id: CODEX, cwd: folder}}) + '\n');
  const old = new Date(Date.now() - 72 * 3600_000);
  fs.utimesSync(rollout, old, old);
  fs.writeFileSync(path.join(codex, 'session_index.jsonl'), JSON.stringify({id: CODEX, thread_name: 'Release prep'}) + '\n');

  await signIn(page, await host.start());
  async function pick(agent, label, title) {
    await page.goto(page.url().replace(/#.*$/, '#/sessions'));
    await page.locator('#new-session').click();
    const dialog = page.locator('#create-dialog');
    await dialog.locator('label.agent-card', {hasText: agent}).click();
    // The sheet opens where this project was last used, so step into app only when it has not.
    const current = page.locator('#folder-current');
    if ((await current.textContent()) !== 'app') await page.locator('#folder-list button', {hasText: 'app'}).click();
    await expect(current).toHaveText('app');
    await expect(page.locator('#cwd')).toHaveValue(folder);
    if (!await page.locator('#continue-earlier').evaluate(details => details.open)) await page.locator('#continue-earlier summary').click();
    await page.locator('#discover-sessions').click();
    await expect(page.locator('#native-status')).toContainText('found');
    const options = await page.locator('#native-session option').allTextContents();
    await page.locator('#native-session').selectOption({label: options.find(text => text.startsWith(label))});
    await page.locator('#session-title').fill(title);
    return options;
  }

  // Claude Code: listed by time, never by what was said; the older one continues as it is.
  const options = await pick('Claude Code', 'Session from', 'Old one');
  expect(options).toHaveLength(3);
  expect(options.join(' ')).not.toContain('private words');
  await audit(page, testInfo, 'continue-earlier');
  await page.locator('#native-session').selectOption(OLD);
  await page.locator('#launch-button').click();
  await expect(page.locator('#output')).toContainText('Continuing: --resume ' + OLD);
  await expect(page.locator('#output')).not.toContainText('--fork-session');

  // A second Aterus session of the same one is refused with fixed text.
  await pick('Claude Code', 'Session from', 'Again');
  await page.locator('#native-session').selectOption(OLD);
  await page.locator('#launch-button').click();
  await expect(page.locator('#create-error')).toHaveText('That earlier session is already open in Aterus. Open it from the session list instead.');
  await page.locator('#close-create').click();

  // Used on the computer an hour ago: Aterus continues a copy and says so.
  await pick('Claude Code', 'Session from', 'Recent one');
  await page.locator('#native-session').selectOption(RECENT);
  await page.locator('#launch-button').click();
  await expect(page.locator('#output')).toContainText('Continuing: --resume ' + RECENT + ' --fork-session');
  await expect(page.locator('#toast')).toContainText('continued a copy');

  // Codex: the name the user gave, and a copy on request.
  await pick('Codex', 'Release prep', 'Codex copy');
  await page.locator('#resume-copy').check();
  await page.locator('#launch-button').click();
  await expect(page.locator('#output')).toContainText('Continuing: fork ' + CODEX);

  // P3: this project now opens where the work is, with the agent it was using.
  await page.goto(page.url().replace(/#.*$/, '#/sessions'));
  await page.locator('#new-session').click();
  await expect(page.locator('#folder-current')).toHaveText('app');
  await expect(page.locator('#create-place-text')).toHaveText('app');
  expect(await page.locator('#agent-select').inputValue()).toBe('codex');
  await page.locator('#close-create').click();

  // The one refused start (400) is expected; nothing else may fail.
  expect(problems.filter(text => !/status of 400 \(Bad Request\)/.test(text))).toHaveLength(problems.length - 1);
  expect(problems.filter(text => !/status of 400 \(Bad Request\)/.test(text))).toEqual([]);
});

test('portable context: build, secrets removed, the agent adds its reasons, hand off, the next agent confirms', async ({page, host}, testInfo) => {
  const problems = watch(page);
  await signIn(page, await host.start());
  await page.locator('#empty-new').click();
  await page.locator('#create-dialog label.agent-card', {hasText: 'Claude Code'}).click();
  await page.locator('#folder-list button', {hasText: 'app'}).click();
  await page.locator('#session-title').fill('Fix login');
  await page.locator('#launch-button').click();
  await expect(page.locator('#output')).toContainText('Fixture agent ready');
  // A made-up token, new each run, that the context must never carry.
  const token = 'ghp_' + crypto.randomBytes(27).toString('base64').replace(/[^A-Za-z0-9]/g, 'x').slice(0, 36);
  await page.locator('#terminal-input').fill('export GITHUB_TOKEN=' + token);
  await page.locator('#terminal-input').press('Enter');
  await expect(page.locator('#output')).toContainText('You said: export GITHUB_TOKEN=');

  const openHandoff = async () => {
    await page.locator('#session-menu-open').click();
    await page.locator('#menu-handoff').click();
    await expect(page.locator('#handoff-dialog')).toBeVisible();
  };
  await openHandoff();
  await page.locator('#context-build').click();
  await expect(page.locator('#context-summary')).toContainText('removed (github-pat)');
  expect(await page.locator('#context-json').textContent()).not.toContain(token);
  expect(await page.locator('#context-json').textContent()).not.toContain(host.workspace);

  // The agent writes its reasons to the file Aterus names; they are merged and redacted too.
  await page.locator('#context-ask').click();
  await expect(page.locator('#handoff-dialog')).toBeHidden();
  await expect(page.locator('#terminal-input')).toHaveValue(/aterus-context\/[0-9a-f]{16}\.json/);
  await page.locator('#terminal-input').press('Enter');
  await explain(page, 'output-done-' + testInfo.project.name, problems.log, '#output',
    () => expect(page.locator('#output')).toContainText('DONE'));
  await openHandoff();
  await page.locator('#context-merge').click();
  await expect(page.locator('#context-summary')).toContainText('reasons from the agent');
  await expect(page.locator('#context-goal')).toHaveValue('Ship the login fix');
  expect(await page.locator('#context-json').textContent()).not.toMatch(/ghp_[A-Za-z0-9]{36}/);
  await page.locator('#context-json').evaluate(node => { node.parentElement.open = true; });
  await audit(page, testInfo, 'handoff-context');

  // Hand off to Codex: the context goes to aterus-context/ and a short prompt asks to read it.
  await page.locator('#handoff-agent').selectOption('codex');
  await page.locator('#handoff-submit').click();
  await expect(page.locator('#handoff-dialog')).toBeHidden();
  await expect(page.locator('#session-heading')).toContainText('Handoff: Fix login');
  await expect(page.locator('#terminal-input')).toHaveValue(/^Read the file aterus-context\/\d{4}-\d{2}-\d{2}-ship-the-login-fix-[0-9a-f]{6}\.json/);
  await expect(page.locator('#toast')).toContainText('add aterus-context/ to your .gitignore');
  await page.locator('#terminal-input').press('Enter');
  await expect(page.locator('#output')).toContainText('CONTEXT LOADED: Ship the login fix');
  await expect(page.locator('#session-context')).toHaveText('Context loaded ✓', {timeout: 10_000});
  await audit(page, testInfo, 'context-loaded');

  // Neither the project copy nor the saved copy holds the token or an absolute path.
  const folder = path.join(host.workspace, 'app', 'aterus-context');
  const copies = fs.readdirSync(folder).filter(name => /^\d{4}-/.test(name));
  expect(copies).toHaveLength(1);
  const saved = fs.readdirSync(path.join(host.dir, 'data', 'contexts'));
  expect(saved).toHaveLength(1);
  for (const file of [path.join(folder, copies[0]), path.join(host.dir, 'data', 'contexts', saved[0])]) {
    const text = fs.readFileSync(file, 'utf8');
    expect(text).not.toContain(token);
    expect(text).not.toMatch(/ghp_[A-Za-z0-9]{36}/);
    expect(text).not.toContain(host.workspace);
  }
  expect(problems).toEqual([]);
});

test('workspaces: the owner adds and pins a folder, switches project, runs a session there; phones see names only', async ({page, host, browser}, testInfo) => {
  const problems = watch(page);
  const site = path.join(host.dir, 'site');
  fs.mkdirSync(path.join(site, 'web'), {recursive: true});
  await signIn(page, await host.start());
  await expect(page.locator('#project-name')).toHaveText('workspace');

  // Workspaces page: refused folders say why; a typed path is added and pinned.
  await page.evaluate(() => { location.hash = '#/workspaces'; });
  await expect(page.locator('#workspaces-title')).toBeVisible();
  await page.locator('#workspace-input').fill(path.join(host.dir, 'home'));
  await page.locator('#workspace-form button[type="submit"]').click();
  await expect(page.locator('#workspace-error')).toHaveText('Choose a project folder, not your home folder or a folder that holds it.');
  await page.locator('#workspace-input').fill(site);
  await page.locator('#workspace-form button[type="submit"]').click();
  await expect(page.locator('#workspace-status')).toHaveText('site added.');
  await expect(page.locator('#workspace-error')).toHaveText('');
  const row = page.locator('#workspace-list li', {hasText: 'site'});
  await expect(row.locator('code')).toHaveText(site);
  await row.getByRole('button', {name: 'Pin site'}).click();
  await expect(row).toContainText('Pinned');
  await audit(page, testInfo, 'workspaces');

  // Top bar: switch to site. New sessions start there; the cards show both projects.
  await page.locator('#project-switch').click();
  await expect(page.locator('#project-dialog')).toBeVisible();
  await audit(page, testInfo, 'project-switcher');
  await page.locator('#project-options button', {hasText: 'site'}).click();
  await expect(page.locator('#project-name')).toHaveText('site');
  await page.evaluate(() => { location.hash = '#/sessions'; });
  await page.locator('#empty-new').click();
  await expect(page.locator('#create-projects button[aria-pressed="true"]')).toContainText('site');
  await expect(page.locator('#create-projects button')).toHaveCount(2);
  await page.locator('#create-dialog label.agent-card', {hasText: 'Claude Code'}).click();
  await page.locator('#folder-list button', {hasText: 'web'}).click();
  await expect(page.locator('#folder-current')).toHaveText('web');
  await audit(page, testInfo, 'new-session-projects');
  await page.locator('#session-title').fill('Site work');
  await page.locator('#launch-button').click();
  await expect(page.locator('#output')).toContainText('Fixture agent ready');

  // A folder with a running session cannot be removed.
  await page.evaluate(() => { location.hash = '#/workspaces'; });
  await row.getByRole('button', {name: 'Remove site'}).click();
  await expect(page.locator('#workspace-remove-dialog')).toBeVisible();
  await audit(page, testInfo, 'workspace-remove');
  await page.locator('#workspace-remove-confirm').click();
  await expect(page.locator('#workspace-error')).toHaveText('Sessions are still running in that folder. End them first, then remove it.');

  // A phone sees the projects by name and the session by project and folder; never a path.
  await page.locator('#nav-devices').click();
  await page.locator('#phone-create').click();
  await expect(page.locator('#phone-qr')).toBeVisible();
  const pairUrl = (await page.locator('#phone-address').textContent()).trim();
  const phoneContext = await browser.newContext({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true,
    userAgent: ANDROID, colorScheme: testInfo.project.use.colorScheme});
  try {
    const phone = await phoneContext.newPage();
    const phoneProblems = watch(phone);
    await phone.goto(host.base + '/' + new URL(pairUrl).hash);
    await explain(phone, 'device-name-' + testInfo.project.name, phoneProblems.log, '#device-name',
      () => phone.locator('#device-name').fill('E2E phone'));
    await phone.locator('#pair-submit').click();
    await expect(phone.locator('#pair-verification')).toHaveText(/^\s*\d{3}\s*\d{3}\s*$/);
    const code = (await phone.locator('#pair-verification').textContent()).replace(/\s/g, '');
    const request = page.locator('#phone-requests li', {hasText: 'E2E phone'});
    await request.locator('input').fill(code);
    await expect(request, 'the sixth digit approves without anything being pressed').toBeHidden();
    await expect(phone.locator('#shell')).toBeVisible();
    await expect(phone.locator('#project-name')).toHaveText('workspace', {timeout: 10_000});
    await expect(phone.locator('#nav-workspaces')).toBeHidden();
    await expect(phone.locator('.session-row', {hasText: 'Site work'})).toContainText('site/web');
    const state = await phone.evaluate(async () => (await fetch('/api/state')).text());
    expect(state).not.toContain(host.dir);
    expect(state).toContain('"name": "site"');
    await phone.locator('#project-switch').click();
    await phone.locator('#project-options button', {hasText: 'site'}).click();
    await phone.locator('#new-session').click();
    await expect(phone.locator('#cwd-field')).toBeHidden();
    await expect(phone.locator('#folder-list button', {hasText: 'web'})).toBeVisible();
    await audit(phone, testInfo, 'phone-new-session-projects');
    await phone.locator('#close-create').click();
    // Before pairing the phone is not signed in yet (401); nothing else may fail.
    expect(phoneProblems.filter(text => !/401 \(Unauthorized\)/.test(text))).toEqual([]);
  } finally {
    await phoneContext.close();
  }

  // Once the session ends, the folder can be removed; nothing in it is touched.
  await page.evaluate(() => { location.hash = '#/sessions'; });
  await page.locator('#sessions .session-row', {hasText: 'Site work'}).click();
  await endSession(page);
  await page.locator('#end-confirm').click();
  await expect(page.locator('#session-ended')).toBeVisible();
  await page.evaluate(() => { location.hash = '#/workspaces'; });
  await row.getByRole('button', {name: 'Remove site'}).click();
  await page.locator('#workspace-remove-confirm').click();
  await expect(page.locator('#workspace-status')).toHaveText('site removed.');
  await expect(page.locator('#workspace-list li')).toHaveCount(1);
  await expect(page.locator('#project-name')).toHaveText('workspace');
  expect(fs.existsSync(path.join(site, 'web'))).toBe(true);
  // The expected refusals: the home folder, and removing while a session ran.
  expect(problems.filter(text => !/400 \(Bad Request\)/.test(text))).toEqual([]);
});
