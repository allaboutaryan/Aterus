// README and website images, captured from a real host with made-up demo projects ("storefront",
// "api-server") and a stand-in agent that prints scripted lines. Same safety as the end-to-end
// tests: 127.0.0.1, throwaway data, no real agent, no tunnel. Run with `npm run media`.
import {test, expect} from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {Host, signIn, watch} from './harness.mjs';
import {ANSWER, PROMPTS, SCRIPTS} from './prompts.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW = path.join(ROOT, '.artifacts', 'media', 'raw');

// The stand-in agent: answers the help probes like the test fixture, then prints the scripted
// reply to each of the Guide page's prompts, from e2e/prompts.mjs — the one source the website
// and these pictures share. Codex's real approval wording marks the cart session "Needs you".
// No network, no files.
const DEMO_AGENT = `#!/usr/bin/env python3
# Demo agent for README images only. No network, no files.
import sys, time
if any(a in ('--help', '-h', '--version', '-v', 'help') for a in sys.argv[1:]):
    if sys.argv[1] in ('resume', 'fork'):
        print('Usage: codex ' + sys.argv[1] + ' [SESSION_ID]')
    else:
        print('demo 0.0.0 (fixture)\\nUsage: claude [--model MODEL] [--resume ID] [--fork-session] [-c, --config KEY=VALUE] [--settings FILE]')
    sys.exit(0)
# The sign-in status checks, answered the way a signed-in CLI answers them, so the readiness
# card in the pictures shows the state an ordinary user is in rather than an unprobed stub.
if sys.argv[1:3] == ['auth', 'status']:
    print('{"loggedIn": true}')
    sys.exit(0)
if sys.argv[1:3] == ['login', 'status']:
    print('Logged in using ChatGPT')
    sys.exit(0)
SCRIPTS = ${JSON.stringify(SCRIPTS)}
print('Demo agent ready.', flush=True)
for line in sys.stdin:
    text = line.strip().lower()
    key = 'yes' if text.startswith(('y', '1')) else text
    for out in SCRIPTS.get(key, ['* Noted: ' + line.strip()]):
        print(out, flush=True)
        time.sleep(0.05)
`;

class DemoHost extends Host {
  constructor() {
    super();
    for (const name of ['storefront/src', 'storefront/tests', 'api-server/db']) fs.mkdirSync(path.join(this.dir, name), {recursive: true});
    fs.writeFileSync(path.join(this.dir, 'storefront/src/cart.js'), '// demo file\n');
    for (const name of ['claude', 'codex']) fs.writeFileSync(path.join(this.dir, 'bin', name), DEMO_AGENT, {mode: 0o755});
  }
  get workspace() { return path.join(this.dir, 'storefront'); }
}

const prompt = id => PROMPTS.find(item => item.id === id).prompt;
// The run captures at 2x (see e2e/media.config.mjs) so the website's crops can be sharp. Every
// README and docs picture is taken at CSS scale instead, which is the size it has always been.
const shot = (page, name) => page.screenshot({path: path.join(RAW, name + '.png'), scale: 'css'});
// One element, cropped by the browser: used where a full frame would show a folder path, a
// pairing address or a QR code that has no place in a public screenshot.
const clip = (locator, name) => locator.screenshot({path: path.join(RAW, name + '.png'), scale: 'css'});
// The phone runs in its own context at 2x, because a 390 px screen needs it to stay legible.
// Those captures keep every pixel; only the desktop ones above come back to CSS scale.
const phoneShot = (page, name) => page.screenshot({path: path.join(RAW, name + '.png')});
const phoneClip = (locator, name) => locator.screenshot({path: path.join(RAW, name + '.png')});

// A crop spanning several elements, for the website. A whole 1440x900 window drawn into a
// 547 px column puts the app's own 14 px text at about 5 px, which nobody can read; cropping to
// the part that carries the point lets the website draw it near its real size. `pad` is in CSS
// pixels and the clip is in CSS pixels too, so this is independent of deviceScaleFactor.
async function clipRegion(page, locators, name, pad = 16) {
  const boxes = await Promise.all(locators.map(async locator => {
    const box = await locator.boundingBox();
    if (!box) throw new Error(`clipRegion ${name}: ${locator} is not visible`);
    return box;
  }));
  const left = Math.min(...boxes.map(b => b.x)) - pad;
  const top = Math.min(...boxes.map(b => b.y)) - pad;
  const right = Math.max(...boxes.map(b => b.x + b.width)) + pad;
  const bottom = Math.max(...boxes.map(b => b.y + b.height)) + pad;
  const view = page.viewportSize();
  const clipBox = {
    x: Math.max(0, left),
    y: Math.max(0, top),
    width: Math.min(right, view.width) - Math.max(0, left),
    height: Math.min(bottom, view.height) - Math.max(0, top),
  };
  await page.screenshot({path: path.join(RAW, name + '.png'), clip: clipBox});
  return clipBox;
}

// The website draws these crops at roughly half the width they were taken at, so they are taken
// in a narrower window: the app's own rows pack tighter and its text lands near its real size
// once the page scales the picture down. Still above the app's 900 px breakpoint, so this is
// the same desktop layout, just less empty room across each row.
const SITE_VIEW = {width: 1040, height: 900};
async function siteShot(page, locators, name) {
  const before = page.viewportSize();
  await page.setViewportSize(SITE_VIEW);
  await page.waitForTimeout(300);
  const box = await clipRegion(page, locators, name);
  await page.setViewportSize(before);
  await page.waitForTimeout(300);
  return box;
}

// The one-time "Going back keeps the agent running" hint, closed so the terminal shows more.
async function dismissHint(page) {
  const got = page.getByRole('button', {name: 'Got it'});
  if (await got.isVisible()) await got.click();
}

// Starts a session from the New session sheet and sends one scripted line. With `sheet`, the
// filled-in sheet is photographed just before it launches.
async function startSession(page, {project, agent, title, folder, line, sheet}) {
  await page.locator('#new-session').click();
  // With one project added there is nothing to choose between, and the sheet offers no cards.
  const card = page.locator('#create-projects button', {hasText: project});
  if (await card.isVisible()) await card.click();
  await page.locator('#create-dialog label.agent-card', {hasText: agent}).click();
  // The sheet opens where this project was last used, so step in only when it has not.
  if (folder && (await page.locator('#folder-current').textContent()) !== folder) {
    await page.locator('#folder-list button', {hasText: folder}).click();
  }
  if (folder) await expect(page.locator('#folder-current')).toHaveText(folder);
  await page.locator('#session-title').fill(title);
  if (sheet) {
    // The sheet is taller than the window; the top is the part that explains itself, and the
    // owner-only "Folder path" field below stays out of the frame with it.
    await page.locator('#create-dialog').evaluate(node => { node.scrollTop = 0; });
    await page.waitForTimeout(200);
    await shot(page, sheet);
  }
  await page.locator('#launch-button').click();
  await expect(page.locator('#output')).toContainText('Demo agent ready');
  await page.locator('#terminal-input').fill(line);
  await page.locator('#terminal-input').press('Enter');
}

test('media: demo screenshots, the phone approval flow and the cards', async ({page, browser}, testInfo) => {
  const scheme = testInfo.project.use.colorScheme;
  fs.mkdirSync(RAW, {recursive: true});
  const host = new DemoHost();
  try {
    const problems = watch(page);
    // The guided setup, step 2 of 5: the folders agents may use, named rather than spelled out
    // as paths. Captured before the wizard is skipped, because this is the screen a new visitor
    // actually meets, and the website's Get started page shows it as the third step.
    const owner = await host.start();
    await page.goto(owner);
    await expect(page).toHaveURL(/#\/welcome$/);
    await page.locator('#welcome-next').click();
    await expect(page.locator('#welcome-count')).toHaveText('Step 2 of 5');
    await expect(page.locator('#welcome-folder')).not.toContainText(host.dir);
    await shot(page, `setup-wizard-${scheme}`);
    // The website's "how it works" step 1 shows the card alone, not the window holding it, and
    // stops at the folder button: the typed-path field, the Continue row and the "Already set
    // up? Skip setup" way out are all for someone sitting in front of the app. Cropping there
    // also keeps the picture wide rather than tall, which is the shape the page draws it in.
    await siteShot(page, [page.locator('#welcome-count'), page.locator('#welcome-projects'),
      page.locator('#welcome-choose')], `site-setup-${scheme}`);
    await page.locator('#welcome-skip').click();
    await expect(page).toHaveURL(/#\/sessions$/);
    // The host checks each agent's sign-in in the background, a few seconds after the first
    // request. The pictures wait for that answer instead of showing the "not checked yet" state.
    await expect.poll(async () => page.evaluate(() => fetch('/api/state').then(response => response.json())
      .then(state => state.agents.every(agent => agent.readiness !== 'unverified'))), {timeout: 40_000}).toBe(true);
    await page.evaluate(() => { location.hash = '#/workspaces'; });
    await page.locator('#workspace-input').fill(path.join(host.dir, 'api-server'));
    await page.locator('#workspace-form button[type="submit"]').click();
    await expect(page.locator('#workspace-status')).toHaveText('api-server added.');
    await page.evaluate(() => { location.hash = '#/sessions'; });

    await startSession(page, {project: 'storefront', agent: 'Claude Code', title: 'Release notes for 2.4', line: prompt('docs')});
    await expect(page.locator('#output')).toContainText('CHANGELOG.md for 2.4.0');
    await page.locator('#close-terminal').click();
    await startSession(page, {project: 'api-server', agent: 'Claude Code', title: 'Speed up product search', folder: 'db', line: prompt('search')});
    await expect(page.locator('#output')).toContainText('0012_name_index');
    await page.locator('#close-terminal').click();
    await startSession(page, {project: 'storefront', agent: 'Codex', title: 'Fix cart rounding', folder: 'src', line: prompt('cart'),
      sheet: `mac-new-session-${scheme}`});
    await expect(page.locator('#output')).toContainText('$ npm test');
    await dismissHint(page);
    await shot(page, `mac-session-${scheme}`);
    await page.locator('#close-terminal').click();
    await expect(page.locator('#group-attention .session-row', {hasText: 'Fix cart rounding'})).toContainText('Needs you', {timeout: 10_000});
    await shot(page, `mac-sessions-${scheme}`);
    // The website's hero shows this list, not the whole window: the heading that counts the
    // sessions, and the rows under it with "Fix cart rounding" marked Needs you.
    await siteShot(page, [page.locator('#sessions-page .section-title'), page.locator('#sessions')],
      `site-sessions-${scheme}`);

    // The project switcher, cropped to the dialog: it lists projects by name, and the folder each
    // one lives in never appears, so the picture carries no path from this computer.
    await page.locator('#project-switch').click();
    await expect(page.locator('#project-options button')).toHaveCount(2);
    expect(await page.locator('#project-dialog').innerText()).not.toContain(host.dir);
    await clip(page.locator('#project-dialog'), `mac-workspaces-${scheme}`);
    await page.locator('#project-close').click();

    // Pair a phone the normal way: QR address, 6-digit code typed on the computer.
    await page.locator('#nav-devices').click();
    await page.locator('#phone-create').click();
    await expect(page.locator('#phone-qr')).toBeVisible();
    const pairUrl = (await page.locator('#phone-address').textContent()).trim();
    const context = await browser.newContext({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true,
      deviceScaleFactor: 2, colorScheme: scheme});
    try {
      const phone = await context.newPage();
      const phoneProblems = watch(phone);
      await phone.goto(host.base + '/' + new URL(pairUrl).hash);
      await phone.locator('#device-name').fill('iPhone');
      await phone.locator('#pair-submit').click();
      await expect(phone.locator('#pair-verification')).toHaveText(/^\s*\d{3}\s*\d{3}\s*$/);
      const code = (await phone.locator('#pair-verification').textContent()).replace(/\s/g, '');
      const request = page.locator('#phone-requests li', {hasText: 'iPhone'});
      // The sixth digit approves by itself, so nothing is pressed here: the request row goes
      // away on its own. Pressing Approve would race the row's own removal.
      await request.locator('input').fill(code);
      await expect(request).toBeHidden();
      await expect(page.locator('#phone-setup')).toHaveAttribute('data-state', 'paired');
      await expect(phone.locator('#shell')).toBeVisible();

      // What a freshly paired phone sees first: the short list of things left to set up. The
      // alerts step is offered because a session is running; it is declined before the picture,
      // because headless Chromium reports notifications as blocked whatever it is told, and a
      // phone that has never been asked is not a phone that said no.
      const setup = phone.locator('#setup-card');
      await expect(setup).toBeVisible();
      await expect(phone.locator('#setup-steps li')).toHaveText([
        /Add Aterus to your Home Screen/, /Turn on alerts when a session needs you/, /Start a session/]);
      await phone.locator('#setup-steps button', {hasText: 'Not now'}).click();
      await expect(phone.locator('#setup-steps li')).toHaveText([/Add Aterus to your Home Screen/, /Start a session/]);
      await phone.waitForTimeout(400);
      await phoneShot(phone, `phone-finish-setup-${scheme}`);
      await phone.locator('#setup-dismiss').click();
      await expect(setup).toBeHidden();

      const row = phone.locator('#group-attention .session-row', {hasText: 'Fix cart rounding'});
      await expect(row).toContainText('Needs you', {timeout: 10_000});
      await phone.waitForTimeout(400);
      await phoneShot(phone, `phone-sessions-${scheme}`);

      // The hero flow, one frame per step: open the question, answer it, see the result.
      const frames = [];
      const frame = async (ms) => {
        const name = `flow-${scheme}-${String(frames.length).padStart(2, '0')}`;
        await phoneShot(phone, name);
        frames.push({file: name + '.png', ms});
      };
      await frame(1600);
      await row.click();
      await expect(phone.locator('#output')).toContainText('$ npm test');
      await dismissHint(phone);
      await phone.waitForTimeout(400);
      await frame(2200);
      await phoneShot(phone, `phone-question-${scheme}`);

      // The answer bar on its own: the agent's own choices, each one a full-width tap target.
      const bar = phone.locator('#answer-bar');
      await expect(bar).toBeVisible();
      await expect(bar.locator('.answer-option')).toHaveCount(3);
      await phoneClip(bar, `phone-answer-bar-${scheme}`);

      const answer = ANSWER;
      const field = phone.locator('#terminal-input');
      await field.click();
      for (let i = 1; i <= answer.length; i += 3) {
        await field.fill(answer.slice(0, i));
        await frame(120);
      }
      await field.fill(answer);
      await frame(700);
      await field.press('Enter');
      await expect(phone.locator('#output')).toContainText('now totals $1.01');
      // The finished state, with nothing left over from the question: the choices go with the
      // answer, so a picture of this moment must not still be offering them.
      await expect(phone.locator('#answer-bar')).toBeHidden();
      await phone.waitForTimeout(400);
      await frame(3200);
      await phoneShot(phone, `phone-done-${scheme}`);
      fs.writeFileSync(path.join(RAW, `flow-${scheme}.json`), JSON.stringify(frames, null, 2));

      // The paired devices list, cropped: no QR code and no pairing address in the frame.
      await page.locator('#nav-devices').click();
      await expect(page.locator('#devices-list .device-row')).toHaveCount(2, {timeout: 15_000});
      const devices = await page.locator('#devices-list').innerText();
      expect(devices).toContain('iPhone');
      expect(devices).not.toContain(new URL(pairUrl).host);
      await clip(page.locator('#devices-list'), `mac-devices-${scheme}`);

      // Before pairing the phone is not signed in yet (401); nothing else may fail.
      expect(phoneProblems.filter(text => !/401 \(Unauthorized\)/.test(text))).toEqual([]);
    } finally {
      await context.close();
    }
    expect(problems).toEqual([]);
  } finally {
    await host.dispose();
  }
});

// The GitHub social preview (1280×640) and the website's share image (1200×630): the brand,
// the pitch, and the phone screenshot captured above. Only in the dark run.
test('media: social preview and share image', async ({page}, testInfo) => {
  test.skip(testInfo.project.use.colorScheme !== 'dark', 'the cards are drawn once');
  const phone = fs.readFileSync(path.join(RAW, 'phone-question-dark.png')).toString('base64');
  const logo = fs.readFileSync(path.join(ROOT, 'dist/icon.svg')).toString('base64');
  for (const [name, width, height] of [['social-preview', 1280, 640], ['og-image', 1200, 630]]) {
    await page.setViewportSize({width, height});
    await page.setContent(`<!doctype html><html><head><style>
      html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden;background:#18231c;color:#f3f1ea;
        font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
      .wrap{display:flex;align-items:center;height:100%;padding:0 72px;box-sizing:border-box;gap:56px}
      .text{flex:1}
      .brand{display:flex;align-items:center;gap:20px;font-size:44px;font-weight:700;letter-spacing:-.02em}
      .brand img{width:72px;height:72px;border-radius:18px;box-shadow:0 0 0 2px #3a4c40}
      h1{font-size:64px;line-height:1.05;margin:40px 0 24px;letter-spacing:-.03em;font-weight:700}
      h1 span{color:#d7f477}
      p{font-size:27px;line-height:1.4;margin:0;color:#c9cfc4;max-width:620px}
      .agents{margin-top:32px;font-size:21px;color:#9aa595}
      .phone{width:300px;height:${height + 40}px;margin-top:120px;border-radius:44px;border:10px solid #2b3a30;
        background:url(data:image/png;base64,${phone}) top/cover;box-shadow:0 30px 80px rgba(0,0,0,.45)}
    </style></head><body><div class="wrap"><div class="text">
      <div class="brand"><img alt="" src="data:image/svg+xml;base64,${logo}">Aterus</div>
      <h1>Your coding agents,<br><span>within reach.</span></h1>
      <p>Run coding agents on your own computer. Answer them from your phone.</p>
      <div class="agents">Claude Code · Codex · Gemini · OpenCode · Kiro · Pi</div>
    </div><div class="phone"></div></div></body></html>`);
    await page.screenshot({path: path.join(RAW, name + '.png'), scale: 'css'});
  }
});

// Every prompt the Guide page offers, typed into a real session in the demo project. The page
// shows the prompts, never a result, and this is what makes each one a prompt that has been
// run rather than a sentence someone liked the sound of.
test('media: the Guide page prompts run in the demo project', async ({page}, testInfo) => {
  test.skip(testInfo.project.use.colorScheme !== 'dark', 'the prompts are run once');
  const host = new DemoHost();
  try {
    const problems = watch(page);
    await signIn(page, await host.start());
    for (const item of PROMPTS) {
      await startSession(page, {project: 'storefront', agent: 'Codex', title: item.title, line: item.prompt});
      for (const line of item.reply) {
        if (line.trim()) await expect(page.locator('#output')).toContainText(line.trim());
      }
      await page.locator('#close-terminal').click();
    }
    await expect(page.locator('#sessions .session-row')).toHaveCount(PROMPTS.length);
    expect(problems).toEqual([]);
  } finally {
    await host.dispose();
  }
});
