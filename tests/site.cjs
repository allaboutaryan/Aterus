// Public website contract (dist/): one design source with the host, CSP-safe markup, basic
// accessibility, links that resolve, install guidance from the host's single source, a plain
// security page, and every old address kept. Fixtures only: nothing is fetched.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {pathToFileURL} = require('node:url');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
// Main pages are in the header; guides are linked from every page's footer, so each page is one
// click from any other (and two from a search result at most).
const MAIN = ['index.html', 'start.html', 'install.html', 'guide.html', 'security.html', 'faq.html'];
// The app bar names four pages. Get started is reached from the hero and the footer, so it
// is not in the bar: a visitor who already has Aterus should not be sent to install it.
const NAV = ['install.html', 'guide.html', 'security.html', 'faq.html'];
const GUIDES = ['claude-code-iphone.html', 'codex-phone.html', 'approve-from-phone.html', 'continue-on-phone.html'];
const PAGES = [...MAIN, ...GUIDES];
const SITE = 'https://aterus.pages.dev/';
const canonical = page => SITE + (page === 'index.html' ? '' : page);
const VERSION = read('host/VERSION').trim();
// What the public is allowed to see. host/VERSION is what is being built next; PUBLISHED is the
// newest release anybody can actually download, and the two are only equal on release day.
const PUBLISHED = JSON.parse(read('dist/published.json'));
const DOWNLOAD = PUBLISHED.downloads + 'Aterus-mac-arm64.zip';
const REPO = 'https://github.com/allaboutaryan/Aterus';
const REPORT = REPO + '/security/advisories/new';

// The pixel size of a PNG or WebP, from its header alone: the site ships only these two.
function pictureSize(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  const kind = bytes.subarray(12, 16).toString('latin1');
  if (kind === 'VP8X') return [bytes.readUIntLE(24, 3) + 1, bytes.readUIntLE(27, 3) + 1];
  if (kind === 'VP8L') {
    const bits = bytes.readUInt32LE(21);
    return [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1];
  }
  if (kind === 'VP8 ') return [bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff];
  return null;
}


(async () => {
  // The host's sign-in and install guidance is the one source for agent install commands.
  globalThis.document = {createElement: tag => ({tag, textContent: '', className: ''})};
  const {INSTALL} = await import(pathToFileURL(path.join(ROOT, 'host/public/js/agent-guide.js')).href);
  // The Guide's prompts and the home page's demo transcript come from one committed source,
  // the same one the capture harness builds its stand-in agent from.
  const {ANSWER, PROMPTS, YES} = await import(pathToFileURL(path.join(ROOT, 'e2e/prompts.mjs')).href);
  const NAMES = {claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini', opencode: 'OpenCode', kiro: 'Kiro', pi: 'Pi'};

  // ---- One design source: tokens and the theme bootstrap are the host's own files, unchanged.
  // The website and the app share one theme bootstrap, byte for byte: whatever sets the theme
  // on one has to set it the same way on the other, or a reader moving between them sees a
  // flash of the wrong one. The token files are deliberately NOT the same file any more: the
  // website is built on the Material 3 role set generated from the brand seed, while the app
  // keeps its own smaller palette. What follows holds the website's own tokens to that scheme.
  assert.equal(read('dist/theme.js'), read('host/public/js/theme.js'), 'dist/theme.js must equal the host theme bootstrap');
  const style = read('dist/style.css');
  const tokens = read('dist/tokens.css');
  const defined = new Set([...tokens.matchAll(/(--md-sys-[\w-]+)\s*:/g)].map(match => match[1]));
  assert(defined.size >= 120, 'tokens.css defines the Material 3 roles, not a handful: ' + defined.size);
  for (const role of ['--md-sys-color-primary', '--md-sys-color-on-primary', '--md-sys-color-surface',
    '--md-sys-color-surface-container-high', '--md-sys-color-outline-variant',
    '--md-sys-typescale-display-small-size', '--md-sys-typescale-label-large-size',
    '--md-sys-shape-corner-full', '--md-sys-elevation-level2', '--md-sys-spacing-4',
    '--md-sys-state-hover-opacity', '--md-sys-motion-easing-standard', '--md-sys-touch-target'])
    assert(defined.has(role), 'tokens.css defines ' + role);
  for (const [, used] of style.matchAll(/var\((--md-sys-[\w-]+)/g))
    assert(defined.has(used), 'style.css uses ' + used + ', which tokens.css does not define');
  // Every colour, font size, radius and spacing in the stylesheet is one of those tokens. A
  // literal is a value nobody can retheme, nobody can find again, and no audit can check.
  const TOKENED = new Set(['color', 'background', 'background-color', 'fill', 'border-color',
    'font-size', 'border-radius', 'gap', 'row-gap', 'column-gap',
    'padding', 'padding-block', 'padding-inline', 'padding-block-start', 'padding-block-end',
    'padding-inline-start', 'padding-inline-end',
    'margin', 'margin-block', 'margin-inline', 'margin-block-start', 'margin-block-end',
    'margin-inline-start', 'margin-inline-end']);
  // Keywords a token cannot express, and that carry no design decision of their own.
  const PLAIN = /^(0|auto|none|inherit|initial|unset|currentcolor|transparent|normal|1)$/i;
  for (const rule of style.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/\{([^{}]*)\}/g)) {
    for (const declaration of rule[1].split(';')) {
      const colon = declaration.indexOf(':');
      if (colon < 0) continue;
      const property = declaration.slice(0, colon).trim().toLowerCase();
      const value = declaration.slice(colon + 1).trim();
      if (!TOKENED.has(property) || !value || PLAIN.test(value)) continue;
      const left = value.replace(/var\(--md-sys-[\w-]+\)/g, 'T');
      assert.doesNotMatch(left, /#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(|\boklch\(/i,
        'style.css: ' + property + ': ' + value + ' is a literal colour, not a Material 3 token');
      assert.doesNotMatch(left, /(?<![\w-])\d*\.?\d+(px|rem|em|pt|%|vw|vh|ch)/i,
        'style.css: ' + property + ': ' + value + ' is a literal length, not a Material 3 token');
    }
  }
  assert.doesNotMatch(style, /#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i, 'style.css takes every colour from tokens.css');
  assert.doesNotMatch(style, /@import|url\(\s*['"]?https?:/i, 'no remote styles, images or fonts');
  // The typeface is ours, served from here. One from someone else's server would tell them who
  // is reading this page, and the Content Security Policy would refuse it anyway.
  const faces = [...style.matchAll(/@font-face\s*\{([^}]*)\}/g)];
  assert.equal(faces.length, 1, 'style.css declares exactly one typeface');
  assert.deepEqual([...faces[0][1].matchAll(/url\(\s*["']([^"']+)["']/g)].map(match => match[1]),
    ['fonts/roboto-flex-latin.woff2'], 'the typeface is served from this origin');
  assert.match(faces[0][1], /font-display:\s*swap/, 'text is readable while the typeface loads');
  const fontBytes = fs.statSync(path.join(DIST, 'fonts', 'roboto-flex-latin.woff2')).size;
  assert(fontBytes <= 102400, 'the typeface is ' + fontBytes + ' bytes, over the 100 KiB budget');
  assert(fs.existsSync(path.join(DIST, 'fonts', 'OFL.txt')), 'the typeface ships its licence');
  assert.match(style, /prefers-reduced-motion/, 'reduced motion is respected');
  assert.match(style, /:focus-visible/, 'visible focus');
  assert.match(style, /(^|\n)pre\s*\{[^}]*white-space:\s*pre-wrap/, 'command blocks wrap instead of scrolling, so keyboard users can read them');

  const APPLE_OPEN = 'https://support.apple.com/en-us/102445';
  const WSL_INSTALL = 'https://learn.microsoft.com/windows/wsl/install';
  // The published release's own files. They are the only external addresses the site offers as
  // downloads, and they are built from published.json rather than typed, so a page cannot link
  // to a build that is not released.
  const published = new Set(PUBLISHED.artifacts.map(artifact => PUBLISHED.downloads + artifact.file));
  const allowedExternal = new Set([REPO, REPO + '/issues', REPO + '/releases', REPORT, 'https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/', APPLE_OPEN, WSL_INSTALL,
    ...published,
    ...Object.values(INSTALL).flatMap(entry => [entry.page, entry.noteSource].filter(Boolean))]);

  const seen = {titles: [], descriptions: []};
  for (const page of PAGES) {
    const html = read('dist/' + page);
    const where = 'dist/' + page;
    assert.match(html, /^<!doctype html>\n<html lang="en"/i, where + ': doctype and lang');
    assert.match(html, /<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">/, where + ': viewport');
    // The theme is set before the stylesheets load, so the page never flashes the wrong theme.
    const head = html.slice(0, html.indexOf('</head>'));
    const order = ['<script src="theme.js"></script>', '<link rel="stylesheet" href="tokens.css">', '<link rel="stylesheet" href="style.css">'].map(tag => head.indexOf(tag));
    assert(order.every(index => index >= 0) && order[0] < order[1] && order[1] < order[2], where + ': theme.js, then tokens.css, then style.css');
    // CSP-safe markup: no inline scripts, styles or handlers (the CSP would block them anyway).
    // Every script is a file. The one exception is structured data: a JSON-LD data block, which
    // browsers never run (the CSP's script-src does not apply to it), so it must parse as JSON.
    for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
      if (match[1] === ' type="application/ld+json"') { JSON.parse(match[2]); continue; }
      assert.match(match[1], /\ssrc="[^"]+"/, where + ': every script is a file');
      assert.equal(match[2].trim(), '', where + ': no inline script');
    }
    assert.doesNotMatch(html, /<style\b|\sstyle="|\son[a-z]+="/i, where + ': no inline styles or event handlers');
    assert.doesNotMatch(html, /(?:src|srcset)="https?:/i, where + ': no remote assets');
    // The canonical address is the one absolute link allowed, and only to this site.
    assert.doesNotMatch(html.replace(/<link rel="canonical" href="https:\/\/aterus\.pages\.dev\/[a-z0-9-]*(?:\.html)?">/g, ''), /<link\b[^>]*href="https?:/i, where + ': no remote stylesheets or icons');
    // No typeface from anybody else's server, on any page, and ours is asked for early.
    assert.doesNotMatch(html, /fonts\.googleapis\.com|fonts\.gstatic\.com|use\.typekit|typekit\.net|fonts\.bunny\.net/i, where + ': no font from another origin');
    assert.match(html, /<link rel="preload" href="fonts\/roboto-flex-latin\.woff2" as="font" type="font\/woff2" crossorigin>/, where + ': the typeface is preloaded');
    assert.doesNotMatch(html, /[\w.+-]+@[\w-]+\.[\w.]+/, where + ': no email addresses');
    assert.doesNotMatch(html, /curl[^<]*\|\s*(?:ba)?sh|\birm\b[^<]*\|\s*iex/i, where + ': no piped install commands');
    // Landmarks and structure.
    assert.match(html, /<a class="skip" href="#main">Skip to content<\/a>/, where + ': skip link');
    assert.equal((html.match(/<main id="main"/g) || []).length, 1, where + ': one main landmark');
    assert.equal((html.match(/<h1\b/g) || []).length, 1, where + ': one h1');
    let level = 1;
    for (const match of html.matchAll(/<h([1-6])\b/g)) {
      assert(Number(match[1]) <= level + 1, where + ': heading levels never skip (h' + level + ' to h' + match[1] + ')');
      level = Number(match[1]);
    }
    const nav = html.match(/<nav [^>]*aria-label="Main">([\s\S]*?)<\/nav>/);
    assert(nav, where + ': main navigation');
    for (const target of NAV) assert.match(nav[1], new RegExp('href="' + target + '"'), where + ': nav links ' + target);
    const guides = html.match(/<nav [^>]*aria-label="Guides">([\s\S]*?)<\/nav>/);
    assert(guides, where + ': guides navigation in the footer');
    for (const target of GUIDES) assert.match(guides[1], new RegExp('href="' + target + '"'), where + ': guides nav links ' + target);
    // You are told where you are wherever the page you are on is linked: in the app bar for
    // the four pages it names, in the footer's guides for a walkthrough, on its own wordmark
    // for the home page. Get started is in neither bar, so it has nothing to mark.
    if (NAV.includes(page)) assert.match(nav[1], new RegExp('href="' + page + '"[^>]*aria-current="page"'), where + ': current page marked in the app bar');
    else if (GUIDES.includes(page)) assert.match(guides[1], new RegExp('href="' + page + '"[^>]*aria-current="page"'), where + ': current page marked in the guides');
    else if (page === 'index.html') assert.match(html, /<a class="brand" href="\.\/" aria-current="page">/, where + ': the wordmark marks the home page');
    assert.match(html, /href="start\.html"/, where + ': every page offers Get started');
    // Search and sharing: a unique title of 50-60 characters, a description of 140-160, the
    // canonical address, Open Graph and Twitter cards with the share image.
    const meta = name => { const m = head.match(new RegExp('<meta (?:name|property)="' + name + '" content="([^"]*)">')); return m && m[1]; };
    const title = head.match(/<title>([^<]*)<\/title>/)[1].replace(/&amp;/g, '&');
    assert(title.length >= 50 && title.length <= 60, where + ': title is 50-60 characters, not ' + title.length);
    const description = meta('description').replace(/&amp;/g, '&');
    assert(description.length >= 140 && description.length <= 160, where + ': description is 140-160 characters, not ' + description.length);
    seen.titles.push(title); seen.descriptions.push(description);
    assert.match(head, new RegExp('<link rel="canonical" href="' + canonical(page).replace(/\./g, '\\.') + '">'), where + ': canonical URL');
    assert.equal(meta('og:url'), canonical(page), where + ': og:url is the canonical URL');
    assert.equal(meta('og:title'), head.match(/<title>([^<]*)<\/title>/)[1], where + ': og:title');
    assert.equal(meta('og:description'), meta('description'), where + ': og:description');
    assert.equal(meta('og:type'), 'website');
    assert.equal(meta('og:site_name'), 'Aterus');
    assert.equal(meta('og:image'), SITE + 'og-image.png', where + ': og:image');
    assert.equal(meta('og:image:width'), '1200'); assert.equal(meta('og:image:height'), '630');
    assert(meta('og:image:alt'), where + ': og:image:alt');
    assert.equal(meta('twitter:card'), 'summary_large_image', where + ': twitter card');
    for (const name of ['twitter:title', 'twitter:description', 'twitter:image']) assert(meta(name), where + ': ' + name);
    assert.doesNotMatch(head, /noindex/, where + ': indexable');
    // Images keep their space while loading (no layout shift), and the space is the right
    // shape: a size that does not match the file's own is a box the picture then jumps out of.
    for (const match of html.matchAll(/<img\b[^>]*>/g)) {
      assert.match(match[0], /\swidth="\d+" height="\d+"/, where + ': image has width and height');
      const src = match[0].match(/\ssrc="([^"]+)"/);
      const file = src && path.join(ROOT, 'dist', src[1]);
      if (!file || !fs.existsSync(file)) continue;
      const real = pictureSize(fs.readFileSync(file));
      if (!real) continue;
      const said = [Number(match[0].match(/\swidth="(\d+)"/)[1]), Number(match[0].match(/\sheight="(\d+)"/)[1])];
      assert.ok(Math.abs(said[0] / said[1] - real[0] / real[1]) < 0.01,
        where + ': ' + src[1] + ' is declared ' + said.join('x') + ' but the file is ' + real.join('x'));
    }
    assert.match(html, /<footer\b/, where + ': footer');
    for (const match of html.matchAll(/<img\b[^>]*>/g)) assert.match(match[0], /\salt="[^"]*"/, where + ': every image has alt text');
    // Links: local files and fragments resolve; external links are allowlisted and open safely.
    const ids = page => new Set([...read('dist/' + page).matchAll(/\sid="([^"]+)"/g)].map(m => m[1]));
    for (const match of html.matchAll(/<a\b([^>]*)>/g)) {
      const href = (match[1].match(/\shref="([^"]*)"/) || [])[1];
      assert(href !== undefined, where + ': link without href');
      if (/^https?:/.test(href)) {
        assert(allowedExternal.has(href) || href.startsWith(REPO + '/blob/main/'), where + ': external link not allowlisted: ' + href);
        // A download navigates to a file and leaves the page where it is, so it stays in this
        // tab. Reverse tabnabbing needs a new browsing context to nab, so there is none to
        // guard against here; every link that does open one still carries the guard.
        if (!published.has(href)) {
          assert.match(match[1], /target="_blank" rel="noopener noreferrer"/, where + ': external link opens safely: ' + href);
        } else {
          assert.doesNotMatch(match[1], /target=/, where + ': a download stays in this tab: ' + href);
        }
        continue;
      }
      const [file, fragment] = href.split('#');
      const target = file === '' ? page : file === './' ? 'index.html' : file;
      assert(fs.existsSync(path.join(DIST, target)), where + ': link target exists: ' + href);
      if (fragment) assert(ids(target).has(fragment), where + ': fragment exists: ' + href);
    }
  }

  assert.equal(new Set(seen.titles).size, PAGES.length, 'every title is unique');
  assert.equal(new Set(seen.descriptions).size, PAGES.length, 'every description is unique');

  // ---- Structured data: the app, the organization and the site on the home page; the FAQ page's
  // questions are exactly the ones it shows. Values must be true: version, price, download.
  const ld = page => [...read('dist/' + page).matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => JSON.parse(m[1]));
  const graph = ld('index.html').flatMap(doc => doc['@graph'] || [doc]);
  const byType = type => graph.find(item => item['@type'] === type);
  const app = byType('SoftwareApplication');
  assert(app && byType('Organization') && byType('WebSite'), 'index.html describes the app, the organization and the site');
  assert.equal(app.softwareVersion, PUBLISHED.version, 'structured data names the published version');
  assert.equal(app.offers.price, '0', 'the app is free');
  assert.equal(app.downloadUrl, DOWNLOAD, 'and points at the published release, not at this site');
  assert(!('aggregateRating' in app) && !('review' in app), 'no ratings or reviews that do not exist');
  for (const doc of PAGES.flatMap(ld)) assert.equal(doc['@context'], 'https://schema.org');
  const faq = ld('faq.html').find(doc => doc['@type'] === 'FAQPage');
  assert(faq, 'faq.html has FAQPage data');
  const faqHtml = read('dist/faq.html');
  // Each answer is a <details>, so the page works with no script; the question keeps its
  // heading so the page still outlines, and the pair is what the FAQPage data has to repeat.
  const items = [...faqHtml.matchAll(/<details class="faq-item" id="[^"]+"><summary><h3>([^<]+)<\/h3><\/summary><p>([^<]+)<\/p><\/details>/g)];
  assert(items.length >= 10, 'faq.html answers more than a handful of questions: ' + items.length);
  const shown = items.map(m => m[1].replace(/&amp;/g, '&').replace(/&#39;|&rsquo;/g, "'"));
  assert.deepEqual(faq.mainEntity.map(q => q.name), shown, 'FAQPage questions match the questions on the page, in order');
  // Expand all is the one thing HTML cannot do by itself, so it is written hidden and the
  // script reveals it: a reader with no JavaScript is never shown a control that does nothing.
  assert.match(faqHtml, /<button class="button text" id="faq-expand" type="button" hidden>Expand all<\/button>/, 'Expand all starts hidden');
  assert.match(faqHtml, /<script src="faq\.js" defer><\/script>/, 'faq.html loads the script that reveals it');
  const faqScript = read('dist/faq.js');
  assert.match(faqScript, /button\.hidden = false/, 'faq.js reveals the control it works');
  assert.match(faqScript, /Collapse all/, 'and the label says what the next press will do');
  const answers = items.map(m => m[2].replace(/&amp;/g, '&'));
  assert.deepEqual(faq.mainEntity.map(q => q.acceptedAnswer.text), answers, 'FAQPage answers match the answers on the page, in order');
  for (const q of faq.mainEntity) assert(q.acceptedAnswer.text.length > 40, 'every FAQ answer has text');

  // ---- Crawling: robots.txt allows everything and names the sitemap; the sitemap lists every page.
  const robots = read('dist/robots.txt');
  assert.match(robots, /^User-agent: \*\nAllow: \/\n/m, 'robots.txt allows all');
  assert.match(robots, new RegExp('^Sitemap: ' + SITE + 'sitemap\\.xml$', 'm'));
  const sitemap = read('dist/sitemap.xml');
  assert.match(sitemap, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.deepEqual([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]), PAGES.map(canonical), 'sitemap lists every page by its canonical URL');
  for (const match of sitemap.matchAll(/<lastmod>([^<]+)<\/lastmod>/g)) assert.match(match[1], /^\d{4}-\d{2}-\d{2}$/);
  const og = fs.readFileSync(path.join(DIST, 'og-image.png'));
  assert.deepEqual([og.readUInt32BE(16), og.readUInt32BE(20)], [1200, 630], 'og-image.png is 1200 x 630');

  // <label> holds phrasing content only. The three steps on the home page held an <h3> and a <p>
  // inside one, which the W3C validator rejects, and the obvious repair -- a <div> -- is flow
  // content too and is rejected for the same reason. This is the guard, so the repair cannot
  // come back: no element that is flow-only may appear between <label> and </label>.
  {
    const FLOW_ONLY = ['div', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'dl',
      'table', 'section', 'article', 'aside', 'nav', 'header', 'footer', 'figure', 'form',
      'fieldset', 'blockquote', 'pre', 'hr', 'main', 'address', 'details'];
    for (const page of [...PAGES, '404.html']) {
      for (const [, inside] of read('dist/' + page).matchAll(/<label\b[^>]*>(.*?)<\/label>/gs)) {
        for (const tag of FLOW_ONLY) {
          assert.doesNotMatch(inside, new RegExp('<' + tag + '\\b', 'i'),
            page + ': <' + tag + '> inside a <label>, which may hold phrasing content only');
        }
      }
    }
  }

  // releases.json describes the build in progress. install.js is already forbidden from fetching
  // it; this is the other half, because the text a reader sees before any script runs is written
  // into the markup. One page said "listed in releases.json" there and nothing caught it.
  // RELEASE-NOTES.md went the same way: the footer linked it from every page, and what it
  // describes is the build in progress too, so a reader who followed it read the notes for
  // something they cannot download. The footer names the published releases instead.
  for (const page of [...PAGES, '404.html']) {
    const html = read('dist/' + page);
    assert.doesNotMatch(html, /releases\.json/,
      page + ' names releases.json, which describes the build in progress, not the release');
    assert.doesNotMatch(html, /RELEASE-NOTES\.md/,
      page + ' names RELEASE-NOTES.md, which is not part of the site any more');
  }
  // Neither file is in the folder the site serves. Both addresses still answer, as a redirect
  // to the published thing each was wanted for, so a link in a released build is not a dead
  // end -- but the contents stay out of the site, which is the part that mattered: what they
  // hold is the build in progress. The server may name them only to redirect them, never in
  // the allowlist it serves files from. tests/pages.cjs checks the redirects themselves.
  const served = read('backend/server.cjs');
  const opens = served.indexOf('const assets = new Map(');
  const allowlist = served.slice(opens, served.indexOf('\n]);', opens));
  assert.ok(allowlist.length > 200, 'the allowlist is where this test thinks it is');
  for (const gone of ['releases.json', 'RELEASE-NOTES.md']) {
    assert.ok(!fs.existsSync(path.join(DIST, gone)),
      'dist/' + gone + ' describes the build in progress and is not served; it lives in release/');
    assert.ok(fs.existsSync(path.join(ROOT, 'release', gone)), 'release/' + gone + ' exists');
    assert.ok(!allowlist.includes(gone), 'the server does not serve ' + gone);
    assert.match(served, new RegExp("\\['" + gone.replace('.', '\\.') + "', '[^']+'\\]"),
      'the server redirects ' + gone + ' rather than leaving it a dead end');
  }

  // Structured data: one entity per address. Two FAQPage blocks on one page is two answers to
  // the same question, and a search engine picks one of them.
  {
    const blocks = [...read('dist/faq.html').matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)]
      .map(match => JSON.parse(match[1]));
    const kinds = blocks.flatMap(block => (block['@graph'] || [block]).map(node => node['@type']));
    assert.equal(kinds.filter(kind => kind === 'FAQPage').length, 1,
      'faq.html declares exactly one FAQPage');
  }

  // A page may mark itself as current, and no page may mark somewhere it is not.
  for (const page of [...PAGES, '404.html']) {
    const html = read('dist/' + page);
    for (const [, tag] of html.matchAll(/(<a [^>]*aria-current="page"[^>]*>)/g)) {
      const href = (tag.match(/href="([^"]*)"/) || [])[1] || '';
      const self = page === 'index.html'
        ? ['./', 'index.html', '']
        : [page, './' + page];
      assert.ok(self.includes(href.split('#')[0]),
        page + ' marks ' + href + ' as the current page, and it is not');
    }
  }

  // ---- Home: what Aterus is, how pairing works, and the old anchors still work.
  // #connect is kept here only so links that were handed out before the address form moved to
  // Get started still land on a page with a way forward. Nothing current may point at it: the
  // form itself is start.html#connect, and a reader who asks for "Open my workspace" must get
  // the form, not the closing download card.
  {
    const manifest = JSON.parse(read('dist/manifest.webmanifest'));
    assert.equal(manifest.start_url, '/start.html#connect', 'the installed app opens the address form');
    const workspace = manifest.shortcuts.find(shortcut => /workspace/i.test(shortcut.name));
    assert.equal(workspace.url, '/start.html#connect', 'and so does its shortcut');
    assert.equal(manifest.theme_color, manifest.background_color, 'one colour, stated once');
    const light = read('dist/index.html')
      .match(/<meta name="theme-color" content="([^"]+)" media="\(prefers-color-scheme: light\)">/);
    assert.equal(manifest.theme_color, light[1], 'the manifest agrees with the pages about light');
    for (const page of PAGES) {
      assert.doesNotMatch(read('dist/' + page), /href="(?:\.\/|index\.html)?#connect"/,
        page + ' links the retired #connect anchor instead of start.html#connect');
    }
  }
  const index = read('dist/index.html');
  for (const id of ['how', 'pairing', 'install', 'connect']) assert.match(index, new RegExp('\\sid="' + id + '"'), 'index.html keeps #' + id);
  for (const id of ['connection-notice', 'update-notice', 'apply-update'])
    assert.match(index, new RegExp('\\sid="' + id + '"'), 'index.html keeps #' + id + ' for install.js');
  for (const id of ['connect-form', 'host-url', 'connect-error'])
    assert.doesNotMatch(index, new RegExp('\\sid="' + id + '"'), 'the address form is off the home page: #' + id);
  assert.doesNotMatch(index, /<script src="connect.js"/, 'the home page no longer needs connect.js');
  assert.match(index, /href="start\.html"/, 'the home page sends a new visitor to Get started');

  // ---- Get started: three steps for the computer you are on, the other platforms always on
  // the page, the macOS screen in the words macOS uses, and the address form behind a
  // disclosure at the end rather than in front of every visitor.
  const start = read('dist/start.html');
  for (const id of ['mac', 'windows', 'linux', 'open-anyway', 'connect'])
    assert.match(start, new RegExp('<section[^>]*\\sid="' + id + '"'), 'start.html #' + id);
  for (const id of ['connect-form', 'host-url', 'connect-error', 'install-app', 'install-guide', 'install-instructions', 'close-install'])
    assert.match(start, new RegExp('\\sid="' + id + '"'), 'start.html holds #' + id + ' for connect.js and install.js');
  assert.match(start, /<script src="connect.js" defer><\/script>/, 'start.html loads connect.js');
  assert.match(start, /<script src="start.js" defer><\/script>/, 'start.html loads start.js');
  assert.match(start, /<details id="connect-details">[\s\S]*?<summary>I already have Aterus on my computer<\/summary>/, 'the address form sits behind a disclosure');
  assert(start.indexOf('id="connect-form"') > start.indexOf('id="open-anyway"'), 'the address form comes after the install steps, not before them');
  // Detection is a convenience: every platform stays in the document, so a wrong guess costs a
  // tap. Nothing on this page may be hidden behind the guess.
  for (const id of ['mac', 'windows', 'linux'])
    assert.doesNotMatch(start.slice(start.indexOf('<section class="wrap platform" id="' + id + '"'), start.indexOf('</section>', start.indexOf('id="' + id + '"'))),
      /\shidden\b/, 'start.html never hides the ' + id + ' steps');
  const detect = read('dist/start.js');
  for (const key of ['userAgentData', 'navigator.platform', 'start-os', 'start-detected'])
    assert(detect.includes(key), 'start.js detects the platform: ' + key);
  assert.match(detect, /mobile/, 'start.js says plainly that a phone cannot run the host');
  // The version is never typed here either: install.js writes it from published.json. The one
  // place a version may appear is inside a published download address, which is built from that
  // same file; the block near the end of this test holds every such address to it.
  const withoutDownloads = page => [...published].reduce((text, url) => text.split(url).join(''), page);
  assert.doesNotMatch(withoutDownloads(start).replace(/aterus-mac-arm64|icon-\d+|\d{3}x\d{3}|width="\d+" height="\d+"|Python 3\.9|macOS 15|Step 2 of 5|102445|SHA-256|P-256/gi, ''),
    /v\d+\.\d+\.\d+/, 'start.html types no version number');
  assert.match(start, /<span id="platform-release"><\/span>/, 'the version lands in an empty span');
  // Every page registers the service worker (install.js), so any page can be the first one opened offline.
  for (const page of PAGES) assert.match(read('dist/' + page), /<script src="install.js" defer><\/script>/, page + ' registers the service worker');
  assert.match(index, /6-digit code/, 'pairing explains the typed code');
  assert.match(index, /href="install.html"/);
  assert.match(index, /href="security.html"/);

  // Nothing on the site moves on its own any more: the drifting wall of screenshots that used
  // to sit behind the hero is gone, and with it the Pause control WCAG 2.2.2 required of it.
  assert.deepEqual([...style.matchAll(/@keyframes\s+([\w-]+)/g)].map(match => match[1]), [], 'nothing animates by itself');
  for (const gone of ['id="wall"', 'class="tile"', 'id="lightbox"', 'wall-pause'])
    assert.doesNotMatch(index, new RegExp(gone.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'the home page no longer carries ' + gone);
  for (const gone of ['showcase.js', 'demo.js'])
    assert(!fs.existsSync(path.join(DIST, gone)), 'dist/' + gone + ' is removed');

  // Nothing appears only under a pointer: a hover-only control cannot be reached by touch or key.
  for (const rule of style.matchAll(/([^{}]*):hover[^{}]*\{([^}]*)\}/g))
    assert.doesNotMatch(rule[2], /opacity:\s*0\b|visibility:\s*hidden/, 'no control appears only on hover:' + rule[1]);

  // ---- Numbers the page must not type: the release and the recorded test counts are written
  // by install.js from published.json, so the page can never claim a version it did not ship.
  const platform = index.match(/<p class="small" id="platform-line">([\s\S]*?)<\/p>/);
  assert(platform, 'the hero names the platforms');
  assert.doesNotMatch(platform[1].replace(/<[^>]*>/g, ''), /\d/, 'the platform line types no version number');
  assert.match(index, /<span id="platform-release"><\/span>/, 'the version lands in an empty span');
  // The recorded test counts are no longer printed anywhere. published.json only moves on
  // release day, so a count baked into a page is stale the moment the next test is written;
  // the claim a reader can act on, and the page that backs it, stay.
  assert.doesNotMatch(index, /id="test-counts"/, 'the home page no longer prints a test count');
  assert.doesNotMatch(index, /\d[\d,]*\s+(?:of\s+\d[\d,]*\s+)?(?:tests?|checks?|regressions?)\b/i, 'and types no test counts of its own');
  assert.match(index, /checked in an isolated container/i, 'the home page still says where every release is checked');
  const installScriptHome = read('dist/install.js');
  for (const key of ['platform-release', 'published.json'])
    assert(installScriptHome.includes(key), 'install.js fills the home page from published.json: ' + key);
  for (const gone of ['test-counts', 'host_test_result', 'security_regressions_passed', 'development'])
    assert(!installScriptHome.includes(gone), 'install.js no longer writes ' + gone);

  // ---- Copy buttons: always visible, always labelled, one command each.
  for (const page of ['start.html', 'install.html', 'guide.html']) {
    const html = read('dist/' + page);
    const blocks = [...html.matchAll(/<div class="copy-block">([\s\S]*?)<\/div>/g)];
    assert(blocks.length, 'dist/' + page + ' has a copy block');
    for (const block of blocks) {
      assert.match(block[1], /<pre><code>[\s\S]*?<\/code><\/pre>/, 'dist/' + page + ': a copy block holds one block of text');
      assert.match(block[1], /<button class="button secondary copy" type="button" data-copy aria-label="Copy [^"]+">Copy<\/button>/, 'dist/' + page + ': a labelled Copy button that is always there');
    }
    assert.match(html, /<script src="copy\.js" defer><\/script>/, 'dist/' + page + ' loads copy.js');
  }

  // ---- Truth: the session transcript and the Guide's prompts are the harness's own text. The
  // transcript sits on the Guide, beside the prompt it answers, rather than on the home page.
  const guide = read('dist/guide.html');
  const demoStart = guide.indexOf('<ol class="demo-lines"');
  assert(demoStart > 0, 'the guide shows the session transcript');
  // Decoration (the caret) is dropped first; what is left has to be the agent's own text.
  const flat = text => text.replace(/<span [^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/span>/g, '')
    .replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
  const demo = guide.slice(demoStart, guide.indexOf('</ol>', demoStart));
  const transcript = [...demo.matchAll(/<li class="demo-line [^"]*">([\s\S]*?)<\/li>/g)].map(match => flat(match[1]));
  assert.deepEqual(transcript, [PROMPTS[0].prompt, ...PROMPTS[0].reply, ANSWER, ...YES].filter(line => line.trim()).map(flat),
    'the demo transcript is the stand-in agent\u2019s own lines, in order');
  assert.match(guide, /reconstruction/, 'the transcript says what it is');
  assert.equal([...guide.matchAll(/<li class="prompt">/g)].length, PROMPTS.length, 'guide.html shows every prompt the harness runs');
  for (const item of PROMPTS) {
    assert(guide.includes('<pre><code>' + item.prompt + '</code></pre>'), 'guide.html prints the prompt: ' + item.prompt);
    assert(guide.includes('>' + item.title + '</h3>'), 'guide.html titles the prompt: ' + item.title);
  }
  // ---- The byte budget for the website's own scripts, enforced rather than hoped for.
  const scripts = fs.readdirSync(DIST).filter(file => file.endsWith('.js'));
  const scriptBytes = scripts.reduce((total, file) => total + fs.statSync(path.join(DIST, file)).size, 0);
  assert(scriptBytes <= 30720, 'the website ships ' + scriptBytes + ' bytes of JavaScript, over the 30 KiB budget');

  // ---- Install: Mac download, Windows experimental from source, Linux from source with your own cloudflared.
  const install = read('dist/install.html');
  for (const id of ['mac', 'windows', 'linux', 'agents', 'phone']) assert.match(install, new RegExp('<section[^>]*\\sid="' + id + '"'), 'install.html #' + id);
  for (const file of ['Aterus-mac-arm64.zip', 'Aterus-host.zip'])
    assert.match(install, new RegExp('href="' + (PUBLISHED.downloads + file).replace(/[.?]/g, '\\$&') + '"'),
      'install.html links the published ' + file);
  assert.match(install, /href="published\.json"/, 'install.html links the published record');
  assert.doesNotMatch(withoutDownloads(install), /v\d+\.\d+\.\d+/,
    'install.html types no version of its own: install.js writes the published one');
  const section = id => install.slice(install.indexOf('id="' + id + '"'), install.indexOf('</section>', install.indexOf('id="' + id + '"')));
  assert.match(section('windows'), /Experimental/, 'Windows is experimental');
  assert.match(section('windows'), /from source/i);
  assert.match(section('linux'), /from source/i);
  assert.match(section('linux'), /install cloudflared yourself/i);
  // W2: one large Download button with the version; its size and SHA-256 come from published.json.
  const button = install.match(/<a [^>]*id="mac-download"[^>]*>([\s\S]*?)<\/a>/);
  assert(button, 'install.html has the Mac download button');
  assert.match(button[0], /class="button download"/);
  assert.match(button[0], new RegExp('href="' + DOWNLOAD.replace(/[.?]/g, '\\$&') + '"'));
  // The rendered words, not the markup: the label carries spans so that the narrow layout can
  // drop the chip the heading above already says.
  const buttonText = button[1].replace(/<[^>]+>/g, '');
  assert.match(buttonText, /Download for Mac \(Apple Silicon\)/);
  assert.match(button[0], /id="mac-version"/, 'the version in the button is written, never typed');
  assert.match(install, /id="mac-size"/);
  assert.match(install, /id="mac-sha"/);
  const installScript = read('dist/install.js');
  assert.match(installScript, /published\.json/, 'install.js reads the size and SHA-256 from published.json');
  assert.doesNotMatch(installScript, /fetch\('releases\.json'/, 'and never reads the development record');
  assert.match(installScript, /mac-sha/);
  assert.doesNotMatch(install, /<span class="badge ok">Download<\/span>/, 'no download label that is not a link');
  assert.match(style, /\.toc a[^{]*\{[^}]*min-height:\s*var\(--md-sys-touch-target\)/, 'section links are a 48 px target');
  // W1: since macOS 15, Control-click no longer opens an app that is not notarized:
  // System Settings → Privacy & Security → Open Anyway does (Apple Support 102445).
  for (const file of ['README.md', 'dist/start.html', 'dist/install.html', 'docs/USAGE.md']) {
    const text = read(file);
    assert.doesNotMatch(text, /Control-click/, file + ' no longer suggests Control-click');
    assert.match(text, /Privacy &(amp;)? Security/, file + ' names Privacy & Security');
    assert.match(text, /Open Anyway/, file + ' names Open Anyway');
    assert.match(text, /trust the download/, file + ' keeps the trust warning');
  }
  // WSL is the main Windows path; native Windows stays experimental.
  assert.match(section('windows'), /WSL/);
  assert.match(section('windows'), new RegExp('href="' + WSL_INSTALL + '"'));
  assert.match(read('README.md'), /WSL/);
  // W3: one logo everywhere, the app's aterus↗ wordmark (the arrow is decoration).
  for (const page of PAGES) {
    const brands = [...read('dist/' + page).matchAll(/<a class="brand"[^>]*>([\s\S]*?)<\/a>/g)].map(m => m[1]);
    assert(brands.length >= 1, page + ' has the wordmark');
    for (const brand of brands) assert.equal(brand, 'aterus<span aria-hidden="true">↗</span>', page + ' uses the aterus↗ wordmark');
  }
  // The agent table is exactly the host's INSTALL table: same agents, same commands, same pages.
  const codes = text => [...text.matchAll(/<code[^>]*>([^<]*)<\/code>/g)].map(m => m[1]);
  const rows = [...install.slice(install.indexOf('<tbody>'), install.indexOf('</tbody>')).matchAll(/<tr><th scope="row">([^<]+)<\/th>(.*?)<\/tr>/g)];
  assert.deepEqual(rows.map(row => row[1]), Object.keys(INSTALL).map(id => NAMES[id]), 'install.html lists every agent, in order');
  for (const [index, [id, entry]] of Object.entries(INSTALL).entries()) {
    const row = rows[index][2];
    assert.deepEqual(codes(row), entry.commands, 'install.html commands for ' + id);
    assert.deepEqual([...row.matchAll(/href="([^"]+)"/g)].map(m => m[1]), [entry.page, entry.noteSource].filter(Boolean), 'install.html official page (and note source) for ' + id);
    if (entry.note) assert.ok(row.includes(entry.note), 'install.html shows the note for ' + id);
    if (!entry.commands.length) assert.match(row, /Follow the official install page/, id + ' points to its official page');
    // Each command is a block of its own, with the button that copies it, so none of it has to
    // be retyped. The app's own cards do the same thing (host/public/js/agent-guide.js).
    for (const command of entry.commands) {
      assert.ok(install.includes('<div class="command"><code tabindex="0">' + command + '</code>'),
        'install.html gives ' + command + ' a block of its own, reachable by keyboard');
      assert.ok(install.includes('aria-label="Copy the command: ' + command + '">Copy</button>'),
        'install.html offers to copy ' + command);
    }
  }
  // At 390 px the three columns left the Install column 63 px wide and a command came out as
  // five lines of three characters. Below the expanded window the rows are cards, and a command
  // keeps its line and scrolls. e2e/site.spec.mjs measures the result in a browser.
  const command = style.slice(style.indexOf('.command code {'));
  assert.match(command.slice(0, command.indexOf('}')), /white-space: pre;/,
    'style.css keeps a command on one line');
  assert.match(command.slice(0, command.indexOf('}')), /overflow-x: auto;/,
    'style.css lets a command scroll rather than break between letters');
  assert.match(style, /\.agent-table tr \{\s*\n\s*margin-block-end[\s\S]*?border-radius/,
    'style.css draws each agent as a card');
  assert.match(style, /@media \(min-width: 840px\) \{[\s\S]*?\.agent-table \{ display: table; \}/,
    'style.css brings the table back where three columns fit');

  // ---- Security: the protections in plain words, and how to report a problem privately.
  const security = read('dist/security.html');
  for (const [pattern, what] of [
    [/runs? on your computer/i, 'agents run on your computer'],
    [/only from (?:this|your) computer|only on (?:this|your) computer/i, 'owner link works only on the computer'],
    [/6-digit code/, 'pairing code typed on the computer'],
    [/10 minutes/, 'pairing expiry'],
    [/revoke/i, 'revoking a device'],
    [/about 15 seconds/, 'how fast a revoked device is cut off'],
    [/Cloudflare/, 'phone access goes through a Cloudflare tunnel'],
    [/talks to its own provider/, 'agents talk to their providers'],
    [/Enable phone access/, 'the tunnel starts only when you choose'],
    [/never reads, stores or sends/, 'agent credentials'],
    [/workspace folder/i, 'file access stays inside the workspace'],
    [/third-party scripts/i, 'no third-party scripts'],
    [/does not relay|never relays|no relay/i, 'this website relays nothing'],
  ]) assert.match(security, pattern, 'security.html explains: ' + what);
  assert(security.includes('href="' + REPORT + '"'), 'security.html links private vulnerability reporting');

  // ---- Service worker: the new pages are part of the public shell; downloads never are.
  const sw = read('dist/sw.js');
  assert.match(sw, /const CACHE = 'aterus-portal-v10';/);
  assert(sw.includes("'/start.js'"), 'sw.js caches the Get started script');
  assert(sw.includes("'/faq.js'"), 'sw.js caches the FAQ script');
  assert(sw.includes("'/fonts/roboto-flex-latin.woff2'"), 'sw.js caches the typeface, so an offline page is not reset to the system stack');
  for (const gone of ['showcase.js', 'demo.js']) assert(!sw.includes(gone), 'sw.js no longer caches ' + gone);
  for (const file of [...PAGES.slice(1).map(page => '/' + page), '/tokens.css', '/theme.js']) assert(sw.includes("'" + file + "'"), 'sw.js caches ' + file);
  assert.doesNotMatch(sw, /\.zip|releases\.json|\.md'/, 'sw.js never caches downloads or documents');

  // ---- Docs: README and SECURITY.md.
  const readme = read('README.md');
  for (const heading of ['Quick start', 'Install', 'Pair your phone', 'Troubleshooting', 'FAQ', 'Security', 'License'])
    assert.match(readme, new RegExp('^## ' + heading, 'm'), 'README has ## ' + heading);
  const table = readme.slice(readme.indexOf('| Agent | Install |'), readme.indexOf('\n\n', readme.indexOf('| Agent | Install |'))).split('\n').slice(2);
  assert.deepEqual(table.map(line => line.split('|')[1].trim()), Object.keys(INSTALL).map(id => NAMES[id]), 'README lists every agent, in order');
  for (const [index, [id, entry]] of Object.entries(INSTALL).entries()) {
    const cells = table[index].split('|');
    assert.deepEqual([...cells[2].matchAll(/`([^`]+)`/g)].map(m => m[1]), entry.commands, 'README commands for ' + id);
    assert.deepEqual([...cells[3].matchAll(/\]\(([^)]+)\)/g)].map(m => m[1]), [entry.page], 'README official page for ' + id);
    assert.deepEqual([...cells[4].matchAll(/\]\(([^)]+)\)/g)].map(m => m[1]), entry.noteSource ? [entry.noteSource] : [], 'README note source for ' + id);
    if (entry.note) assert.ok(cells[4].includes(entry.note), 'README shows the note for ' + id);
  }
  assert.doesNotMatch(readme, /curl[^\n]*\|\s*(?:ba)?sh/, 'README prints no piped installer');
  const securityDoc = read('SECURITY.md');
  assert(securityDoc.includes(REPORT), 'SECURITY.md links private vulnerability reporting');
  assert.match(securityDoc, /^## Reporting a vulnerability/m);
  assert.match(securityDoc, /^## Supported versions/m);
  for (const file of ['README.md', 'SECURITY.md', 'docs/USAGE.md', 'dist/CONNECT.md', 'DEPLOY.md'])
    assert.doesNotMatch(read(file), /[\w.+-]+@[\w-]+\.[a-z]{2,}/i, file + ': no email addresses');

  // ---- Docs describe today's pairing: scan the QR code, then type the phone's code on the computer.
  for (const file of ['README.md', 'docs/USAGE.md', 'dist/CONNECT.md', 'host/CONNECT.md', 'host/README.md']) {
    const text = read(file);
    assert.doesNotMatch(text, /Create pairing code|compare the six-digit|compare the verification|enter (?:that|the) code at|and enter the code/i, file + ' describes the old pairing flow');
  }

  // ---- Old addresses keep working: the files they name still exist and are served. Every
  // picture is named one by one, the small copies under media/tile included: readdirSync does
  // not recurse, so without this walk a whole folder could ship unserved.
  const mediaFiles = [];
  (function walk(folder) {
    for (const entry of fs.readdirSync(path.join(DIST, 'media', folder), {withFileTypes: true})) {
      const relative = folder ? folder + '/' + entry.name : entry.name;
      if (entry.isDirectory()) walk(relative);
      else mediaFiles.push('media/' + relative);
    }
  })('');
  assert(mediaFiles.some(file => file.startsWith('media/tile/')), 'the small copies ship too');
  const server = read('backend/server.cjs');
  for (const file of ['index.html', 'install.html', 'security.html', 'tokens.css', 'theme.js', 'style.css', 'connect.js', 'install.js', 'sw.js',
    'manifest.webmanifest', 'icon.svg', 'published.json', 'CONNECT.md',
    'faq.js', 'copy.js', 'fonts/roboto-flex-latin.woff2', 'fonts/OFL.txt',
    ...PAGES, 'robots.txt', 'sitemap.xml', 'og-image.png', ...mediaFiles]) {
    assert(fs.existsSync(path.join(DIST, file)), 'dist/' + file + ' exists');
    assert(server.includes("'" + file + "'"), 'server.cjs serves ' + file);
  }
  for (const file of ['docs/USAGE.md', 'DEPLOY.md', 'host/CONNECT.md']) assert(fs.existsSync(path.join(ROOT, file)), file + ' still exists');
  // Retired hosting configs are gone, and nothing points at them.
  for (const file of ['vercel.json', '.openai/hosting.json', 'scripts/connect-backend.cjs']) assert(!fs.existsSync(path.join(ROOT, file)), file + ' is removed');
  assert.match(read('DEPLOY.md'), /formerly/i, 'DEPLOY.md notes the removed Vercel setup');
  // The Render build and start commands are unchanged.
  const render = read('render.yaml');
  assert.match(render, /buildCommand: npm run build\n/);
  assert.match(render, /startCommand: npm start\n/);
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.scripts.build, 'node check.cjs');
  assert.equal(pkg.scripts.start, 'node backend/server.cjs');

  // ---- Only what is published. The site once carried a development build: releases.json sat
  // in dist/ and described 0.4.0, the pages read it, and the zips committed beside it were that
  // build, so Render would have shown and served a version nobody could get from a release. The
  // rule is now that every public page describes published.json and nothing else, that the site
  // serves no binary at all — the strongest form of "never serves an unpublished build" is
  // having none to serve — and that the record of the next build is not in dist/ at all.
  {
    const {execFileSync} = require('node:child_process');
    const semver = /^\d+\.\d+\.\d+$/;
    assert.match(PUBLISHED.version, semver, 'published.json names a version');
    assert.equal(PUBLISHED.tag, 'v' + PUBLISHED.version, 'the tag and the version agree');
    assert.ok(PUBLISHED.downloads.startsWith(REPO + '/releases/download/' + PUBLISHED.tag + '/'),
      'downloads come from that release');
    assert.ok(PUBLISHED.downloads.endsWith('/'));
    assert.deepEqual(PUBLISHED.artifacts.map(a => a.file).sort(), ['Aterus-host.zip', 'Aterus-mac-arm64.zip']);
    for (const artifact of PUBLISHED.artifacts) {
      assert.match(artifact.sha256, /^[0-9a-f]{64}$/, artifact.file + ' has a checksum');
      assert.ok(Number.isInteger(artifact.size_bytes) && artifact.size_bytes > 0, artifact.file + ' has a size');
    }

    // Nothing the public can load may name any version but that one. This is the check that
    // would have caught it: host/VERSION is 0.4.0 while 0.3.1 is the newest release, and the
    // moment a page, the structured data or the script says 0.4.0, this fails.
    const servedText = [...PAGES, 'install.js', 'start.js', 'connect.js', 'published.json', 'manifest.webmanifest']
      .filter(file => fs.existsSync(path.join(DIST, file)))
      .map(file => [file, withoutDownloads(read('dist/' + file))]);
    for (const [file, text] of servedText) {
      // Three numbers with nothing numeric on either side, so 127.0.0.1 and the like are not
      // mistaken for versions.
      for (const [, found] of text.matchAll(/(?<![\d.])v?(\d+\.\d+\.\d+)(?![\d.])/g)) {
        assert.equal(found, PUBLISHED.version,
          'dist/' + file + ' names ' + found + ', which is not the published version ' + PUBLISHED.version);
      }
    }
    if (VERSION !== PUBLISHED.version) {
      for (const [file, text] of servedText) {
        assert.ok(!text.includes(VERSION),
          'dist/' + file + ' shows ' + VERSION + ', which is being built and has not been released');
      }
    }

    // No binary is committed under dist/, so Render has nothing to serve even by accident.
    const tracked = execFileSync('git', ['ls-files', 'dist'], {cwd: ROOT, encoding: 'utf8'}).split('\n').filter(Boolean);
    const binaries = tracked.filter(file => /\.(zip|dmg|exe|pkg|tar\.gz)$/.test(file));
    assert.deepEqual(binaries, [], 'dist/ carries no build artifact: ' + binaries.join(', '));
    assert.doesNotMatch(server, /application\/zip/, 'the server offers no zip of its own');
    assert.ok(read('.gitignore').includes('dist/Aterus-*.zip'), 'and a build dropped there stays out of git');

    // The old download addresses still work, and can only reach the published release.
    for (const artifact of PUBLISHED.artifacts) {
      assert.ok(server.includes('downloads.get(file)') && server.includes('published.downloads + artifact.file'),
        'the server redirects a download to the published release');
      assert.ok(!server.includes("'" + artifact.file + "'"), 'and never serves ' + artifact.file + ' itself');
    }
    assert.ok(server.includes("require('../dist/published.json')"), 'the server reads the published record');
    assert.doesNotMatch(server, /require\('\.\.\/dist\/releases\.json'\)/, 'and not the development one');

    // The redirect above keeps the old addresses answering, which is why none of this 404s --
    // and is exactly why it needs its own check. A link that still resolves can still be wrong:
    // the README sent people to releases.json for a checksum to verify their download against,
    // and releases.json now describes the build in progress. Anyone who followed it would
    // compare 0.3.1's file to 0.4.0's hash and conclude their download was corrupt. So every
    // place the docs hand someone a build must name the release it actually comes from.
    const artifacts = PUBLISHED.artifacts.map(artifact => artifact.file);
    for (const doc of ['README.md', 'docs/USAGE.md']) {
      const text = read(doc);
      for (const [, label, target] of text.matchAll(/\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g)) {
        const named = artifacts.find(file => target.endsWith('/' + file));
        if (named) {
          assert.ok(target.startsWith(PUBLISHED.downloads),
            doc + ' links "' + label + '" to ' + target + ', which is not the published release');
        }
        assert.ok(!/\/releases\.json$/.test(target),
          doc + ' sends a reader to releases.json ("' + label + '"), which describes the build in progress, not the release they can download');
      }
      // And the checksum has to be findable from wherever the download is offered.
      if (text.includes('SHA-256')) {
        assert.match(text, /published\.json|install\.html#mac/,
          doc + ' mentions a SHA-256 without saying where the published one is');
      }
    }
  }

  // The theme toggle. One per page, in the app bar, shipped hidden so a reader with no
  // JavaScript never meets a control that cannot work, and named for a screen reader. The
  // walkthroughs and the 404 page carry it too: the app bar is the same on every page.
  for (const page of [...PAGES, '404.html']) {
    const html = read('dist/' + page);
    const buttons = html.match(/<button[^>]*data-theme-toggle[^>]*>/g) || [];
    assert.equal(buttons.length, 1, page + ' carries exactly one theme toggle');
    assert.match(buttons[0], /\shidden\b/, page + ': the toggle must ship hidden');
    assert.match(buttons[0], /aria-pressed="false"/, page + ': the toggle starts unpressed');
    assert.match(buttons[0], /type="button"/, page + ': the toggle must not submit anything');
    const after = html.slice(html.indexOf(buttons[0]));
    assert.match(after.slice(0, 400), /<span class="visually-hidden">Dark theme<\/span>/,
      page + ': the toggle needs a name a screen reader can read');
  }
  {
    // Nothing reveals or drives the button but theme.js, so the two have to agree.
    const script = read('dist/theme.js');
    assert.match(script, /\[data-theme-toggle\]/, 'theme.js finds the toggle');
    assert.match(script, /aria-pressed/, 'theme.js keeps the pressed state honest');
    assert.match(script, /hidden = false/, 'theme.js reveals the toggle');
    assert.match(script, /AterusTheme\.set/, 'theme.js changes the theme through its one entry point');
  }

  // The 404 page. Cloudflare Pages answers any address that matches no file with this one, and
  // with no file it answers the home page at status 200 instead -- measured on the live site,
  // where /api/sessions came back 200 with the home page's own title. It is not in PAGES because
  // it is deliberately not an address: no canonical, no social card, and noindex.
  {
    const page = read('dist/404.html');
    assert.match(page, /<meta name="robots" content="noindex">/, '404.html must not be indexed');
    assert.doesNotMatch(page, /rel="canonical"|og:url/, '404.html claims no address of its own');
    assert.match(page, /<h1>[^<]+<\/h1>/, '404.html says what happened');
    assert.equal((page.match(/<h1[\s>]/g) || []).length, 1, '404.html has exactly one h1');
    // The same shell as every other page: the app bar, the footer, the tokens and the typeface.
    for (const needed of ['class="site-header"', 'class="appbar-inner"', 'class="site-footer"',
      'href="tokens.css"', 'href="style.css"', 'fonts/roboto-flex-latin.woff2',
      'href="start.html"', 'theme.js']) {
      assert.ok(page.includes(needed), '404.html is missing ' + needed);
    }
    assert.doesNotMatch(page, /https?:\/\/(?!github\.com|aterus\.pages\.dev)/,
      '404.html must load nothing from another origin');
    assert.match(page, /theme-color[^>]*prefers-color-scheme: light/, '404.html themes both schemes');
  }

  console.log('PASS: public site built on the Material 3 tokens with no literal colour, size, radius or spacing, one self-hosted typeface, CSP-safe pages, landmarks and headings, links resolve, install guidance matches the host source, plain security page, old addresses kept, Render commands unchanged');
})().catch(error => { console.error(error); process.exitCode = 1; });
