// The public website in a real browser: every page audited with axe, every picture checked
// against the file behind it, no page wider than the window it is read in, and the two things
// the pages do without JavaScript — the three steps on the home page and every FAQ answer —
// still working with scripting switched off.
//
// The site is served by backend/server.cjs itself, on 127.0.0.1 and an ephemeral port, so what
// is tested is the published allowlist and headers rather than the files on disk. The project
// matrix in playwright.config.mjs runs all of this at 1440, 390 and 360, light and dark.
import {expect, test} from '@playwright/test';
import {createRequire} from 'node:module';
import {audit} from './harness.mjs';

const {createServer} = createRequire(import.meta.url)('../backend/server.cjs');

const PAGES = ['/', '/start.html', '/install.html', '/guide.html', '/security.html', '/faq.html',
  '/claude-code-iphone.html', '/codex-phone.html', '/approve-from-phone.html', '/continue-on-phone.html'];
// Every width the stylesheet changes its mind at, plus the two phones the projects already use.
const WIDTHS = [360, 390, 768, 1024, 1440];
const FAQ_ANSWERS = 14;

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

// The old site shipped boxes that were empty because the file behind them had never been
// written. One flat colour from corner to corner is what that looks like, so that is what this
// looks for: the pictures are served from this origin, so a canvas can read them back.
test('no picture on the site is blank', async ({page}) => {
  const blank = [];
  for (const route of PAGES) {
    await page.goto(base + route, {waitUntil: 'networkidle'});
    await page.evaluate(() => {
      document.querySelectorAll('img[loading="lazy"]').forEach(image => { image.loading = 'eager'; });
    });
    await page.waitForTimeout(600);
    blank.push(...await page.evaluate(route => {
      const flat = [];
      for (const image of document.images) {
        if (!image.getBoundingClientRect().width) continue;
        const name = image.currentSrc.split('/').pop();
        if (!image.naturalWidth || !image.naturalHeight) { flat.push({route, src: name, why: 'never loaded'}); continue; }
        // A small sample is enough: a picture with anything in it has more than one colour.
        const size = 24;
        const canvas = document.createElement('canvas');
        canvas.width = size; canvas.height = size;
        const context = canvas.getContext('2d', {willReadFrequently: true});
        context.drawImage(image, 0, 0, size, size);
        const {data} = context.getImageData(0, 0, size, size);
        const shades = new Set();
        for (let at = 0; at < data.length; at += 4) {
          shades.add((data[at] >> 3) + ',' + (data[at + 1] >> 3) + ',' + (data[at + 2] >> 3));
        }
        if (shades.size < 3) flat.push({route, src: name, why: shades.size + ' colours in the whole picture'});
      }
      return flat;
    }, route));
  }
  expect(blank, 'every picture on the site has something in it').toEqual([]);
});

// Nothing on this site should ask a reader to scroll sideways. The app bar was the one that got
// this wrong, so the check names whatever sticks out rather than only saying that something did.
test('no page scrolls sideways at any width', async ({page}) => {
  const wide = [];
  const before = page.viewportSize();
  for (const width of WIDTHS) {
    await page.setViewportSize({width, height: 900});
    for (const route of PAGES) {
      await page.goto(base + route, {waitUntil: 'networkidle'});
      const over = await page.evaluate(([route, width]) => {
        const room = document.documentElement.clientWidth;
        if (document.documentElement.scrollWidth <= room + 1) return null;
        const guilty = [...document.querySelectorAll('body *')]
          .filter(node => node.getBoundingClientRect().right > room + 1)
          .slice(0, 5)
          .map(node => node.tagName.toLowerCase() + (node.className ? '.' + String(node.className).split(' ')[0] : ''));
        return {route, width, scrollWidth: document.documentElement.scrollWidth, room, guilty};
      }, [route, width]);
      if (over) wide.push(over);
    }
  }
  await page.setViewportSize(before);
  expect(wide, 'every page fits the window it is read in').toEqual([]);
});

// The three steps are radio buttons and labels, so they work with the keyboard the way the
// platform makes them work, and the first one is already chosen in the markup.
test('the three steps can be walked with the keyboard', async ({page}) => {
  await page.goto(base + '/');
  await expect(page.locator('#panel-1')).toBeVisible();
  await expect(page.locator('#panel-2')).toBeHidden();

  await page.locator('.step-list label[for="step-1"]').click();
  await expect(page.locator('#step-1')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#step-2')).toBeChecked();
  await expect(page.locator('#panel-2')).toBeVisible();
  await expect(page.locator('#panel-1')).toBeHidden();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#step-3')).toBeChecked();
  await expect(page.locator('#panel-3')).toBeVisible();
});

test('the home page says everything with no JavaScript', async ({browser}, testInfo) => {
  const context = await browser.newContext({...testInfo.project.use, javaScriptEnabled: false});
  try {
    const page = await context.newPage();
    await page.goto(base + '/');
    await expect(page.locator('h1')).toContainText('Your agents run on your Mac');
    // One step is chosen in the markup, so the picture beside it is there from the first paint.
    await expect(page.locator('#step-1')).toBeChecked();
    await expect(page.locator('#panel-1')).toBeVisible();
    await expect(page.locator('#panel-2')).toBeHidden();
    await expect(page.locator('#panel-3')).toBeHidden();
    // What published.json fills in is missing, and the sentence around it still reads.
    await expect(page.locator('#platform-release')).toBeEmpty();
    await expect(page.locator('#platform-line')).toContainText('macOS on Apple Silicon');
  } finally {
    await context.close();
  }
});

// The theme toggle is the one control in the app bar, and it is offered only when it can work.
test('the theme toggle flips the page and remembers the choice', async ({page}) => {
  await page.goto(base + '/');
  const toggle = page.getByRole('button', {name: 'Dark theme'});
  await expect(toggle).toBeVisible();
  const started = await page.evaluate(() => document.documentElement.dataset.theme);
  await expect(toggle).toHaveAttribute('aria-pressed', started === 'dark' ? 'true' : 'false');

  await toggle.click();
  const flipped = started === 'dark' ? 'light' : 'dark';
  await expect(page.locator('html')).toHaveAttribute('data-theme', flipped);
  await expect(toggle).toHaveAttribute('aria-pressed', flipped === 'dark' ? 'true' : 'false');
  // The name does not change with the state: aria-pressed carries that, and a name that moved
  // would be announced twice and disagree with itself.
  await expect(toggle).toHaveAccessibleName('Dark theme');

  // The choice outlives the page, and the next page in the same visit starts on it.
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', flipped);
  await page.goto(base + '/faq.html');
  await expect(page.locator('html')).toHaveAttribute('data-theme', flipped);
  await expect(page.getByRole('button', {name: 'Dark theme'}))
    .toHaveAttribute('aria-pressed', flipped === 'dark' ? 'true' : 'false');
});

// With no script there is nothing to toggle with, so the button is not offered at all.
test('the theme toggle is not offered without JavaScript', async ({browser}, testInfo) => {
  const context = await browser.newContext({...testInfo.project.use, javaScriptEnabled: false});
  try {
    const page = await context.newPage();
    for (const route of PAGES) {
      await page.goto(base + route);
      await expect(page.locator('[data-theme-toggle]'), `${route}: a dead control`).toBeHidden();
    }
  } finally {
    await context.close();
  }
});

// Each answer is a <details>, so all of them open without a script. Expand all is the one thing
// HTML cannot do by itself, and it is hidden until the script that works it has run.
test('every FAQ answer opens without JavaScript, and Expand all is not offered', async ({browser}, testInfo) => {
  const context = await browser.newContext({...testInfo.project.use, javaScriptEnabled: false});
  try {
    const page = await context.newPage();
    await page.goto(base + '/faq.html');
    await expect(page.locator('details.faq-item')).toHaveCount(FAQ_ANSWERS);
    await expect(page.locator('#faq-expand')).toBeHidden();
    const first = page.locator('details.faq-item').first();
    await expect(first.locator('p')).toBeHidden();
    await first.locator('summary').click();
    await expect(first.locator('p')).toBeVisible();
  } finally {
    await context.close();
  }
});

test('Expand all opens every FAQ answer and closes them again', async ({page}) => {
  await page.goto(base + '/faq.html');
  const button = page.locator('#faq-expand');
  const answers = page.locator('details.faq-item');
  await expect(button).toBeVisible();
  await expect(button).toHaveText('Expand all');
  await expect(answers).toHaveCount(FAQ_ANSWERS);

  await button.click();
  await expect(button).toHaveText('Collapse all');
  expect(await answers.evaluateAll(nodes => nodes.filter(node => node.open).length)).toBe(FAQ_ANSWERS);

  // Closing one by hand makes "Collapse all" a lie, so the label goes back on its own.
  await answers.first().locator('summary').click();
  await expect(button).toHaveText('Expand all');

  await button.click();
  expect(await answers.evaluateAll(nodes => nodes.filter(node => node.open).length)).toBe(FAQ_ANSWERS);
  await button.click();
  expect(await answers.evaluateAll(nodes => nodes.filter(node => node.open).length)).toBe(0);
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

// An install command is a thing to be typed exactly, so it has to be readable as one line. In
// three table columns on a phone it was not: at 390 px the Install column was 63 px wide and
// `brew install --cask claude-code` came down the page as five lines of three characters. Below
// the expanded window each agent is a card now, and each command keeps its own line.
test('an install command is never broken into a column of letters', async ({page}) => {
  await page.goto(base + '/install.html', {waitUntil: 'networkidle'});
  const width = page.viewportSize().width;
  const commands = await page.evaluate(() => [...document.querySelectorAll('#agents .command code')].map(code => {
    const lineHeight = parseFloat(getComputedStyle(code).lineHeight) || 20;
    return {
      text: code.textContent,
      lines: Math.round(code.getBoundingClientRect().height / lineHeight),
      shown: Math.round(code.clientWidth),
      needed: Math.round(code.scrollWidth),
      // A keyboard has to be able to reach anything that scrolls.
      reachable: code.tabIndex >= 0,
    };
  }));
  expect(commands.length).toBe(9);
  for (const command of commands) {
    expect(command.reachable, command.text + ' can be reached by keyboard').toBe(true);
    if (width < 840) {
      expect(command.lines, command.text + ' stays on one line').toBe(1);
      // What is cut off is reachable by scrolling, never by a line break through a word.
      expect(command.shown, command.text + ' is wide enough to read').toBeGreaterThan(200);
    } else {
      // In the table a command may wrap, but between its words, not through the middle of one.
      expect(command.lines, command.text + ' wraps at most once').toBeLessThanOrEqual(2);
    }
  }
  // The copy button is the way past a command too long for the window, so it is always there.
  const buttons = page.locator('#agents .command button[data-copy]');
  await expect(buttons).toHaveCount(9);
  if (width < 840) for (let i = 0; i < 9; i++) await expect(buttons.nth(i)).toBeVisible();
});
