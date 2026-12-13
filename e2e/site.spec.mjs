// The public website in a real browser: every page audited with axe in both themes, the one
// piece of continuous motion stoppable from the keyboard, and the whole page still readable
// with less motion asked for or with no JavaScript at all.
//
// The site is served by backend/server.cjs itself, on 127.0.0.1 and an ephemeral port, so what
// is tested is the published allowlist and headers rather than the files on disk.
import {expect, test} from '@playwright/test';
import {createRequire} from 'node:module';
import {audit} from './harness.mjs';

const {createServer} = createRequire(import.meta.url)('../backend/server.cjs');

const PAGES = ['/', '/start.html', '/install.html', '/guide.html', '/security.html', '/faq.html',
  '/claude-code-iphone.html', '/codex-phone.html', '/approve-from-phone.html', '/continue-on-phone.html'];
const DEMO_LINES = 32;
const TILES = 10;

let server, base;

test.beforeAll(async () => {
  server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = 'http://127.0.0.1:' + server.address().port;
});

test.afterAll(async () => {
  await new Promise(resolve => server.close(resolve));
});

test('every page of the website passes axe', async ({page}, testInfo) => {
  for (const route of PAGES) {
    await page.goto(base + route, {waitUntil: 'networkidle'});
    await audit(page, testInfo, 'site' + (route === '/' ? '-home' : route.replace('.html', '').replace('/', '-')));
  }
});

// A picture drawn wider than the file behind it is a blurred picture. This measures what the
// browser actually did, at this project's width, rather than trusting the markup.
test('no picture is drawn wider than the file behind it', async ({page}) => {
  const stretched = [];
  for (const route of PAGES) {
    await page.goto(base + route, {waitUntil: 'networkidle'});
    // Everything below the fold counts too, so nothing hides behind loading="lazy".
    await page.evaluate(() => {
      document.querySelectorAll('img[loading="lazy"]').forEach(image => { image.loading = 'eager'; });
      window.scrollTo(0, document.body.scrollHeight);
    });
    await page.waitForTimeout(600);
    stretched.push(...await page.evaluate(route => [...document.images]
      .filter(image => image.getBoundingClientRect().width > 0)
      .map(image => ({route, src: image.currentSrc.split('/').pop(),
        drawn: Math.round(image.getBoundingClientRect().width), file: image.naturalWidth}))
      .filter(image => image.drawn > image.file), route));
  }
  expect(stretched, 'every picture is drawn at its own size or smaller').toEqual([]);
});

// WCAG 2.2.2: the wall drifts for longer than five seconds, so there has to be a way to stop
// it that a keyboard can reach. Asking for less motion is not that way: most visitors never do.
test('the moving wall can be reached and stopped with the keyboard', async ({page}) => {
  await page.goto(base + '/');
  const wall = page.locator('#wall'), pause = page.locator('#wall-pause');
  await expect(pause).toBeVisible();
  await expect(wall).toHaveClass(/is-playing/);
  const playState = () => page.locator('.wall-column').first()
    .evaluate(node => getComputedStyle(node).animationPlayState);
  expect(await playState()).toBe('running');

  // Reached by tabbing from the top of the page, not by calling focus() on it.
  await page.locator('body').click({position: {x: 2, y: 2}});
  let reached = false;
  for (let press = 0; press < 24 && !reached; press += 1) {
    await page.keyboard.press('Tab');
    reached = await pause.evaluate(node => node === document.activeElement);
  }
  expect(reached, 'the Pause control is reachable by tabbing').toBe(true);

  await page.keyboard.press('Enter');
  await expect(pause).toHaveAttribute('aria-pressed', 'true');
  expect(await playState()).toBe('paused');
  await page.keyboard.press('Enter');
  await expect(pause).toHaveAttribute('aria-pressed', 'false');
  expect(await playState()).toBe('running');
});

test('nothing moves for a visitor who asked for less motion', async ({browser}, testInfo) => {
  const context = await browser.newContext({...testInfo.project.use, reducedMotion: 'reduce'});
  try {
    const page = await context.newPage();
    await page.goto(base + '/', {waitUntil: 'networkidle'});
    await expect(page.locator('#wall')).not.toHaveClass(/is-playing/);
    await expect(page.locator('#wall-pause')).toBeHidden();
    // The reveal never starts, so there is nothing to replay and nothing is left hidden.
    await expect(page.locator('#demo-replay')).toBeHidden();
    await expect(page.locator('#demo-lines')).not.toHaveClass(/is-stepped/);
    const faded = await page.locator('#demo-lines .demo-line').evaluateAll(nodes =>
      nodes.filter(node => getComputedStyle(node).opacity !== '1').length);
    expect(faded, 'the whole transcript is readable at once').toBe(0);
  } finally {
    await context.close();
  }
});

test('the home page says everything with no JavaScript', async ({browser}, testInfo) => {
  const context = await browser.newContext({...testInfo.project.use, javaScriptEnabled: false});
  try {
    const page = await context.newPage();
    await page.goto(base + '/');
    await expect(page.locator('h1')).toContainText('Your agents keep working');
    // The wall only drifts once a script marks it playing, so this page stands still as well.
    await expect(page.locator('#wall')).not.toHaveClass(/is-playing/);
    await expect(page.locator('#wall-pause')).toBeHidden();
    await expect(page.locator('#lightbox')).toBeHidden();
    await expect(page.locator('.tile')).toHaveCount(TILES);
    await expect(page.locator('#demo-lines .demo-line')).toHaveCount(DEMO_LINES);
    const faded = await page.locator('#demo-lines .demo-line').evaluateAll(nodes =>
      nodes.filter(node => getComputedStyle(node).opacity !== '1').length);
    expect(faded, 'the whole transcript is in the page from the first paint').toBe(0);
    // What releases.json fills in is missing, and the sentence around it still reads.
    await expect(page.locator('#platform-release')).toBeEmpty();
    await expect(page.locator('#platform-line')).toContainText('macOS (Apple Silicon)');
  } finally {
    await context.close();
  }
});

test('a tile opens the screen it shows, and Escape closes it', async ({page}) => {
  await page.goto(base + '/');
  const first = page.locator('.tile').first();
  const caption = (await first.locator('.tile-caption').textContent()).trim();
  await first.click();
  const dialog = page.locator('#lightbox');
  await expect(dialog).toBeVisible();
  await expect(page.locator('#lightbox-close')).toBeFocused();
  await expect(page.locator('#lightbox-caption')).toHaveText(caption);
  await expect(page.locator('#lightbox-count')).toHaveText('1 of ' + TILES);
  await expect(page.locator('#lightbox-image')).toHaveAttribute('alt', caption);
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#lightbox-count')).toHaveText('2 of ' + TILES);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  // The platform hands focus back to the tile that opened it; no code of ours does that.
  await expect(first).toBeFocused();
});

// The Get started page guesses which computer you are on. The guess is a convenience: a wrong
// one must cost a tap, never a dead end, so every platform stays on the page either way.
test('Get started names the computer you are on without hiding the others', async ({browser}, testInfo) => {
  const CASES = [
    ['macOS', 'MacIntel', 'Mac', 'mac'],
    ['Windows', 'Win32', 'Windows PC', 'windows'],
    ['Linux', 'Linux x86_64', 'Linux computer', 'linux'],
  ];
  for (const [modern, legacy, word, id] of CASES) {
    const context = await browser.newContext({...testInfo.project.use});
    try {
      const page = await context.newPage();
      await page.addInitScript(([platform, fallback]) => {
        Object.defineProperty(navigator, 'userAgentData', {get: () => ({platform, mobile: false})});
        Object.defineProperty(navigator, 'platform', {get: () => fallback});
      }, [modern, legacy]);
      await page.goto(base + '/start.html');
      await expect(page.locator('h1')).toHaveText('Get started on your ' + word);
      await expect(page.locator('#' + id)).toHaveClass(/is-detected/);
      // The other two are still here, in the document, one tap away.
      for (const other of CASES.map(item => item[3]).filter(other => other !== id)) {
        await expect(page.locator('#' + other)).toBeVisible();
        await expect(page.locator('#' + other)).not.toHaveClass(/is-detected/);
      }
      await expect(page.locator('#start-switch a')).toHaveCount(3);
    } finally {
      await context.close();
    }
  }
});

// A phone cannot run the host, so the page says so rather than guessing a desktop platform.
// The address form is the one thing on the page that is useful to a phone, and it is right
// there under the disclosure the note names.
test('Get started tells a phone the truth, and asks nobody for a URL up front', async ({browser}, testInfo) => {
  const context = await browser.newContext({...testInfo.project.use});
  try {
    const page = await context.newPage();
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'userAgentData', {get: () => ({platform: 'Android', mobile: true})});
    });
    await page.goto(base + '/start.html');
    await expect(page.locator('#start-detected')).toContainText('runs on your computer, not on this phone');
    await expect(page.locator('h1')).toHaveText('Get started on your computer');
    for (const id of ['mac', 'windows', 'linux']) await expect(page.locator('#' + id)).not.toHaveClass(/is-detected/);
    // Closed to begin with: a first-time visitor is never shown a box asking for a URL.
    await expect(page.locator('#host-url')).toBeHidden();
    await page.locator('#connect-details summary').click();
    await expect(page.locator('#host-url')).toBeVisible();
  } finally {
    await context.close();
  }
});
