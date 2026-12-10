// Aterus end to end: each test runs a real host on 127.0.0.1 with throwaway data and a fake
// agent. The tunnel is never started; the phone is a second browser context on the same host.
import {audit, expect, signIn, test, watch} from './harness.mjs';

test('owner first run: welcome, then skip to Sessions', async ({page, host}, testInfo) => {
  const problems = watch(page);
  const owner = await host.start();
  await page.goto(owner);
  await expect(page).toHaveURL(/#\/welcome$/);
  expect(page.url(), 'the one-use owner token leaves the address bar').not.toContain('owner=');
  await expect(page.locator('#welcome-page')).toBeVisible();
  await expect(page.locator('#welcome-agents')).toContainText('Claude Code');
  await audit(page, testInfo, 'welcome');

  await page.locator('#welcome-skip').click();
  await expect(page).toHaveURL(/#\/sessions$/);
  await expect(page.locator('#sessions-title')).toBeFocused();
  await expect(page.locator('#empty')).toBeVisible();
  await audit(page, testInfo, 'sessions-empty');

  // Skipping is remembered: the welcome does not come back.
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
  const row = page.locator('#sessions .session-card', {hasText: 'E2E session'});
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
  await page.locator('#stop-session').click();
  await expect(page.locator('#end-dialog')).toBeVisible();
  await audit(page, testInfo, 'end-confirm');
  await page.locator('#end-cancel').click();
  await expect(page.locator('#end-dialog')).toBeHidden();
  await expect(page.locator('#stop-session')).toBeEnabled();
  await page.locator('#stop-session').click();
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
    colorScheme: testInfo.project.use.colorScheme});
  try {
  const phone = await phoneContext.newPage();
  const phoneProblems = watch(phone);
  await phone.goto(host.base + '/' + new URL(pairUrl).hash);
  await expect(phone.locator('#pair-form')).toBeVisible();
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
  await request.locator('input').fill(code);
  await request.getByRole('button', {name: 'Approve phone'}).click();
  await expect(page.locator('#phone-setup')).toHaveAttribute('data-state', 'paired');
  await expect(phone).toHaveURL(/#\/sessions$/);
  await expect(phone.locator('#shell')).toBeVisible();
  await audit(phone, testInfo, 'phone-paired');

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
  expect(problems).toEqual([]);
  // A revoked device's last requests are refused (401); nothing else may fail.
  expect(phoneProblems.filter(text => !/401 \(Unauthorized\)/.test(text))).toEqual([]);
  } finally {
    await phoneContext.close();
  }
});

test('reconnects after the host restarts on the computer', async ({page, host}, testInfo) => {
  const problems = watch(page);
  await signIn(page, await host.start());
  await expect(page.locator('#connection-state')).toHaveText('Online');

  const before = problems.length;
  await host.stop();
  await expect(page.locator('#connection-banner')).toBeVisible({timeout: 30_000});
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
  await page.locator('#stop-session').click();
  await page.locator('#end-confirm').click();
  await expect(page.locator('#ended-return')).toHaveText('Back to “Needs sign-in”');
  await expect(page.locator('#ended-again')).toBeHidden();
  await audit(page, testInfo, 'sign-in-ended');
  await page.locator('#ended-return').click();
  await expect(page.locator('#session-heading')).toHaveText('Needs sign-in');
  await expect(page.locator('#input-form')).toBeVisible();
  await page.locator('#close-terminal').click();
  await expect(page.locator('#sessions .session-card')).toHaveCount(2);
  await expect(page.locator('#sessions .session-card', {hasText: 'Needs sign-in'})).toContainText('Running');
  expect(problems).toEqual([]);
});
