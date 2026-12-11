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
const MAIN = ['index.html', 'install.html', 'security.html', 'faq.html'];
const GUIDES = ['claude-code-iphone.html', 'codex-phone.html', 'approve-from-phone.html', 'continue-on-phone.html'];
const PAGES = [...MAIN, ...GUIDES];
const SITE = 'https://aterus.onrender.com/';
const canonical = page => SITE + (page === 'index.html' ? '' : page);
const VERSION = read('host/VERSION').trim();
const REPO = 'https://github.com/allaboutaryan/Aterus';
const REPORT = REPO + '/security/advisories/new';

(async () => {
  // The host's sign-in and install guidance is the one source for agent install commands.
  globalThis.document = {createElement: tag => ({tag, textContent: '', className: ''})};
  const {INSTALL} = await import(pathToFileURL(path.join(ROOT, 'host/public/js/agent-guide.js')).href);
  const NAMES = {claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini', opencode: 'OpenCode', kiro: 'Kiro', pi: 'Pi'};

  // ---- One design source: tokens and the theme bootstrap are the host's own files, unchanged.
  assert.equal(read('dist/tokens.css'), read('host/public/css/tokens.css'), 'dist/tokens.css must equal the host tokens');
  assert.equal(read('dist/theme.js'), read('host/public/js/theme.js'), 'dist/theme.js must equal the host theme bootstrap');
  const style = read('dist/style.css');
  assert.doesNotMatch(style, /#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i, 'style.css takes every colour from tokens.css');
  assert.doesNotMatch(style, /@import|url\(\s*['"]?https?:/i, 'no remote styles or images');
  assert.match(style, /prefers-reduced-motion/, 'reduced motion is respected');
  assert.match(style, /:focus-visible/, 'visible focus');
  assert.match(style, /(^|\n)pre\s*\{[^}]*white-space:\s*pre-wrap/, 'command blocks wrap instead of scrolling, so keyboard users can read them');

  const APPLE_OPEN = 'https://support.apple.com/en-us/102445';
  const WSL_INSTALL = 'https://learn.microsoft.com/windows/wsl/install';
  const allowedExternal = new Set([REPO, REPO + '/issues', REPORT, 'https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/', APPLE_OPEN, WSL_INSTALL,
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
    assert.doesNotMatch(html.replace(/<link rel="canonical" href="https:\/\/aterus\.onrender\.com\/[a-z0-9-]*(?:\.html)?">/g, ''), /<link\b[^>]*href="https?:/i, where + ': no remote stylesheets or icons');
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
    const nav = html.match(/<nav aria-label="Main">([\s\S]*?)<\/nav>/);
    assert(nav, where + ': main navigation');
    for (const target of MAIN.filter(file => file !== 'index.html')) assert.match(nav[1], new RegExp('href="' + target + '"'), where + ': nav links ' + target);
    const guides = html.match(/<nav [^>]*aria-label="Guides">([\s\S]*?)<\/nav>/);
    assert(guides, where + ': guides navigation in the footer');
    for (const target of GUIDES) assert.match(guides[1], new RegExp('href="' + target + '"'), where + ': guides nav links ' + target);
    const current = MAIN.includes(page) ? nav[1] : guides[1];
    assert.match(current, new RegExp('href="' + (page === 'index.html' ? './' : page) + '"[^>]*aria-current="page"'), where + ': current page marked');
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
    // Search engines verify ownership with a meta tag. Only the two known names are accepted, only on
    // the home page, and only a plausible public token: never a secret, a URL or markup.
    const VERIFY = /<meta name="(google-site-verification|msvalidate\.01)" content="([^"]*)">/g;
    for (const match of head.matchAll(VERIFY)) {
      assert.equal(page, 'index.html', where + ': a verification tag belongs on the home page only');
      assert.match(match[2], /^[A-Za-z0-9_-]{20,100}$/, where + ': verification token is a plain public token');
    }
    if (page === 'index.html') {
      assert.match(head, /<!-- search-engine verification: one meta tag per line below this comment, nothing else\. See DEPLOY\.md\. -->/,
        where + ': the verification insertion point is documented in the head');
      const names = [...head.matchAll(VERIFY)].map(match => match[1]);
      assert.equal(new Set(names).size, names.length, where + ': one verification tag per search engine');
    }
    // Images keep their space while loading (no layout shift).
    for (const match of html.matchAll(/<img\b[^>]*>/g)) assert.match(match[0], /\swidth="\d+" height="\d+"/, where + ': image has width and height');
    assert.match(html, /<footer\b/, where + ': footer');
    for (const match of html.matchAll(/<img\b[^>]*>/g)) assert.match(match[0], /\salt="[^"]*"/, where + ': every image has alt text');
    // Links: local files and fragments resolve; external links are allowlisted and open safely.
    const ids = page => new Set([...read('dist/' + page).matchAll(/\sid="([^"]+)"/g)].map(m => m[1]));
    for (const match of html.matchAll(/<a\b([^>]*)>/g)) {
      const href = (match[1].match(/\shref="([^"]*)"/) || [])[1];
      assert(href !== undefined, where + ': link without href');
      if (/^https?:/.test(href)) {
        assert(allowedExternal.has(href) || href.startsWith(REPO + '/blob/main/'), where + ': external link not allowlisted: ' + href);
        assert.match(match[1], /target="_blank" rel="noopener noreferrer"/, where + ': external link opens safely: ' + href);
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
  assert.equal(app.softwareVersion, VERSION, 'structured data names the host version');
  assert.equal(app.offers.price, '0', 'the app is free');
  assert.equal(app.downloadUrl, SITE + 'Aterus-mac-arm64.zip');
  assert(!('aggregateRating' in app) && !('review' in app), 'no ratings or reviews that do not exist');
  for (const doc of PAGES.flatMap(ld)) assert.equal(doc['@context'], 'https://schema.org');
  const faq = ld('faq.html').find(doc => doc['@type'] === 'FAQPage');
  assert(faq, 'faq.html has FAQPage data');
  const faqHtml = read('dist/faq.html');
  const shown = [...faqHtml.matchAll(/<h3 id="[^"]+">([^<]+)<\/h3>/g)].map(m => m[1].replace(/&amp;/g, '&').replace(/&#39;|&rsquo;/g, "'"));
  assert.deepEqual(faq.mainEntity.map(q => q.name), shown, 'FAQPage questions match the questions on the page, in order');
  const answers = [...faqHtml.matchAll(/<div class="faq-item"><h3 id="[^"]+">[^<]+<\/h3><p>([^<]+)<\/p><\/div>/g)].map(m => m[1].replace(/&amp;/g, '&'));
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

  // ---- Home: what Aterus is, how pairing works, and the old anchors still work.
  const index = read('dist/index.html');
  for (const id of ['how', 'pairing', 'install', 'connect']) assert.match(index, new RegExp('\\sid="' + id + '"'), 'index.html keeps #' + id);
  for (const id of ['connect-form', 'host-url', 'connect-error', 'install-app', 'install-guide', 'install-instructions', 'close-install', 'connection-notice', 'update-notice', 'apply-update'])
    assert.match(index, new RegExp('\\sid="' + id + '"'), 'index.html keeps #' + id + ' for connect.js and install.js');
  assert.match(index, /<script src="connect.js" defer><\/script>/);
  // Every page registers the service worker (install.js), so any page can be the first one opened offline.
  for (const page of PAGES) assert.match(read('dist/' + page), /<script src="install.js" defer><\/script>/, page + ' registers the service worker');
  assert.match(index, /6-digit code/, 'pairing explains the typed code');
  assert.match(index, /href="install.html"/);
  assert.match(index, /href="security.html"/);

  // ---- Install: Mac download, Windows experimental from source, Linux from source with your own cloudflared.
  const install = read('dist/install.html');
  for (const id of ['mac', 'windows', 'linux', 'agents', 'phone']) assert.match(install, new RegExp('<section[^>]*\\sid="' + id + '"'), 'install.html #' + id);
  for (const file of ['Aterus-mac-arm64.zip', 'Aterus-host.zip', 'releases.json']) assert.match(install, new RegExp('href="' + file.replace('.', '\\.') + '"'), 'install.html links ' + file);
  assert.match(install, new RegExp('v' + VERSION.replace(/\./g, '\\.')), 'install.html shows the host version');
  const section = id => install.slice(install.indexOf('id="' + id + '"'), install.indexOf('</section>', install.indexOf('id="' + id + '"')));
  assert.match(section('windows'), /Experimental/, 'Windows is experimental');
  assert.match(section('windows'), /from source/i);
  assert.match(section('linux'), /from source/i);
  assert.match(section('linux'), /install cloudflared yourself/i);
  // W2: one large Download button with the version; its size and SHA-256 come from releases.json.
  const button = install.match(/<a [^>]*id="mac-download"[^>]*>([\s\S]*?)<\/a>/);
  assert(button, 'install.html has the Mac download button');
  assert.match(button[0], /class="button download"/);
  assert.match(button[0], /href="Aterus-mac-arm64\.zip"/);
  assert.match(button[0], /\sdownload[\s>]/);
  assert.match(button[1], new RegExp('Download for Mac \\(Apple Silicon\\)[\\s\\S]*v' + VERSION.replace(/\./g, '\\.')));
  assert.match(install, /id="mac-size"/);
  assert.match(install, /id="mac-sha"/);
  const installScript = read('dist/install.js');
  assert.match(installScript, /releases\.json/, 'install.js reads the size and SHA-256 from releases.json');
  assert.match(installScript, /mac-sha/);
  assert.doesNotMatch(install, /<span class="badge ok">Download<\/span>/, 'no download label that is not a link');
  assert.match(style, /\.toc a[^{]*\{[^}]*min-height:\s*var\(--touch\)/, 'section links are 44 px');
  // W1: since macOS 15, Control-click no longer opens an app that is not notarized:
  // System Settings → Privacy & Security → Open Anyway does (Apple Support 102445).
  for (const file of ['README.md', 'dist/install.html', 'docs/USAGE.md']) {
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
  const codes = text => [...text.matchAll(/<code>([^<]*)<\/code>/g)].map(m => m[1]);
  const rows = [...install.slice(install.indexOf('<tbody>'), install.indexOf('</tbody>')).matchAll(/<tr><th scope="row">([^<]+)<\/th>(.*?)<\/tr>/g)];
  assert.deepEqual(rows.map(row => row[1]), Object.keys(INSTALL).map(id => NAMES[id]), 'install.html lists every agent, in order');
  for (const [index, [id, entry]] of Object.entries(INSTALL).entries()) {
    const row = rows[index][2];
    assert.deepEqual(codes(row), entry.commands, 'install.html commands for ' + id);
    assert.deepEqual([...row.matchAll(/href="([^"]+)"/g)].map(m => m[1]), [entry.page, entry.noteSource].filter(Boolean), 'install.html official page (and note source) for ' + id);
    if (entry.note) assert.ok(row.includes(entry.note), 'install.html shows the note for ' + id);
    if (!entry.commands.length) assert.match(row, /Follow the official install page/, id + ' points to its official page');
  }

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
  assert.match(sw, /const CACHE = 'aterus-portal-v5';/);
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

  // ---- Old addresses keep working: the files they name still exist and are served.
  const server = read('backend/server.cjs');
  for (const file of ['index.html', 'install.html', 'security.html', 'tokens.css', 'theme.js', 'style.css', 'connect.js', 'install.js', 'sw.js',
    'manifest.webmanifest', 'icon.svg', 'releases.json', 'CONNECT.md', 'RELEASE-NOTES.md', 'Aterus-mac-arm64.zip', 'Aterus-host.zip',
    ...PAGES, 'robots.txt', 'sitemap.xml', 'og-image.png', ...fs.readdirSync(path.join(DIST, 'media')).map(file => 'media/' + file)]) {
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

  console.log('PASS: public site shares the host design tokens, CSP-safe pages, landmarks and headings, links resolve, install guidance matches the host source, plain security page, old addresses kept, Render commands unchanged');
})().catch(error => { console.error(error); process.exitCode = 1; });
