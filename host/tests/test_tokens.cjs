// Design-token contract: AA contrast in light and dark, one colour source, the type scale,
// focus, reduced motion, touch targets and the theme bootstrap. Fixtures only.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PUBLIC = path.join(__dirname, '../public');
const CSS = path.join(PUBLIC, 'css');
const read = file => fs.readFileSync(path.join(CSS, file), 'utf8');
const tokensSource = read('tokens.css');

// ---- Parse tokens: :root holds the light theme, :root[data-theme="dark"] overrides it.
function block(selector) {
  const start = tokensSource.indexOf(selector + ' {');
  assert(start >= 0, 'tokens.css must define ' + selector);
  const body = tokensSource.slice(tokensSource.indexOf('{', start) + 1, tokensSource.indexOf('}', start));
  return Object.fromEntries([...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(m => [m[1], m[2].trim()]));
}
const light = block(':root');
const dark = {...light, ...block(':root[data-theme="dark"]')};

function resolve(theme, name, seen = new Set()) {
  assert(name in theme, 'missing token ' + name);
  assert(!seen.has(name), 'token cycle at ' + name);
  const value = theme[name];
  const ref = value.match(/^var\((--[\w-]+)\)$/);
  return ref ? resolve(theme, ref[1], new Set([...seen, name])) : value;
}

function rgb(hex) {
  const match = hex.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  assert(match, 'contrast pairs need opaque hex colours, got ' + hex);
  const digits = match[1].length === 3 ? [...match[1]].map(c => c + c).join('') : match[1];
  return [0, 2, 4].map(i => parseInt(digits.slice(i, i + 2), 16) / 255);
}
const luminance = hex => {
  const [r, g, b] = rgb(hex).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

// Text needs 4.5:1; large display text and UI boundaries (focus, control borders) need 3:1.
const TEXT = [
  ['--text', '--bg'], ['--text', '--surface'], ['--text', '--surface-raised'], ['--text', '--surface-subtle'],
  ['--text', '--surface-accent-subtle'], ['--text-muted', '--bg'], ['--text-muted', '--surface'],
  ['--text-muted', '--surface-subtle'], ['--danger', '--bg'], ['--danger', '--surface'], ['--ok', '--bg'],
  ['--ok', '--surface-accent-subtle'], ['--accent-ink', '--accent'], ['--primary-text', '--primary-bg'],
  ['--on-strong', '--strong'], ['--on-strong-muted', '--strong'], ['--on-strong', '--strong-raised'],
  ['--accent', '--strong'], ['--accent', '--strong-raised'], ['--warn-text', '--warn-bg'],
  ['--terminal-fg', '--terminal-bg'],
];
const LARGE = [['--text-display-muted', '--bg'], ['--accent-strong', '--bg'], ['--accent-strong', '--surface-accent-subtle']];
const UI = [
  ['--border-control', '--bg'], ['--border-control', '--surface'], ['--focus', '--bg'], ['--focus', '--surface'],
  ['--focus-on-strong', '--strong'], ['--primary-bg', '--bg'],
];
for (const [label, theme] of [['light', light], ['dark', dark]]) {
  for (const [pairs, minimum] of [[TEXT, 4.5], [LARGE, 3], [UI, 3]]) {
    for (const [fg, bg] of pairs) {
      const ratio = contrast(resolve(theme, fg), resolve(theme, bg));
      assert(ratio >= minimum, `${label}: ${fg} on ${bg} is ${ratio.toFixed(2)}:1, needs ${minimum}:1`);
    }
  }
}

// ---- One colour source: no literal colours outside tokens.css.
const STYLESHEETS = fs.readdirSync(CSS).filter(file => file.endsWith('.css') && file !== 'tokens.css');
assert.deepEqual(STYLESHEETS.sort(), ['base.css', 'components.css', 'views.css']);
const LITERAL = /#[0-9a-f]{3,8}\b|\b(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklch|color-mix)\(|(?<![\w-])(?:white|black|red|green|blue|gray|grey|silver|yellow|orange|purple)(?![\w-])/i;
for (const file of STYLESHEETS) {
  read(file).split('\n').forEach((line, index) => {
    const value = line.replace(/\/\*.*?\*\//g, '');
    assert(!LITERAL.test(value), `${file}:${index + 1} uses a literal colour; use a token: ${line.trim()}`);
  });
}

// ---- Type scale: sizes come from tokens, body is 16px, nothing below 12px.
const scale = Object.entries(light).filter(([name]) => name.startsWith('--text-') && /px$/.test(light[name]));
assert(scale.length >= 5, 'tokens.css defines a type scale');
for (const [name, value] of scale) assert(parseFloat(value) >= 12, `${name} is ${value}; the minimum is 12px`);
assert.equal(light['--text-md'], '16px', 'body text is 16px');
for (const file of STYLESHEETS) {
  for (const match of read(file).matchAll(/font(?:-size)?\s*:\s*([^;]+);/g)) {
    const value = match[1];
    if (/^(inherit|\d+(?:\.\d+)?\s*$)/.test(value) || /^[\d.]+$/.test(value)) continue; // line-height-only/inherit
    const sizes = [...value.matchAll(/(\d+(?:\.\d+)?)(px|rem|em)\b/g)];
    assert(!sizes.length || /var\(--text-/.test(value), `${file}: font size must use a --text-* token: ${value}`);
  }
}
assert.match(read('base.css'), /body\s*\{[^}]*font-size:\s*var\(--text-md\)/, 'body uses the 16px body size');

// ---- Focus, reduced motion and touch targets.
const base = read('base.css');
assert.match(base, /:focus-visible\s*\{[^}]*outline:[^;]*var\(--focus\)/, 'a visible focus style for every control');
assert.match(base, /@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*?transition-duration:\s*0\.01ms !important/, 'reduced motion disables transitions');
assert.match(base, /animation-duration:\s*0\.01ms !important/, 'reduced motion disables animations');
assert.equal(light['--touch'], '44px');
assert.match(base, /button,\s*\n\s*select,\s*\n\s*input:not\(\[type=checkbox\]\):not\(\[type=radio\]\),\s*\n\s*textarea\s*\{[^}]*min-height:\s*var\(--touch\)/,
  'controls are at least 44px tall');

// The back button carries only an arrow on a phone, so it needs a width of its own to stay a
// 44px target; every other control gets there through its text.
const views = read('views.css');
assert.match(views, /\.back-button\s*\{[^}]*min-width:\s*var\(--touch\)/, 'the back button is a 44px target');

// xterm paints its viewport black under the last row, which showed as a black strip above the
// composer in both themes. The viewport takes the terminal's own background instead.
assert.match(views, /#output \.xterm-viewport\s*\{[^}]*background-color:\s*var\(--terminal-bg\)/,
  'no black strip: the terminal viewport uses the terminal background');

// A phone sees the page name in the heading below; the breadcrumb above it only costs height.
assert.match(views, /@media \(max-width: 640px\)\s*\{[\s\S]*?\.breadcrumb\s*\{\s*display:\s*none/,
  'the breadcrumb is not repeated on a phone');

// Start stays on screen while the sheet scrolls.
assert.match(views, /\.sheet \.form-actions\s*\{[^}]*position:\s*sticky/, 'the sheet keeps Start in reach');

// ---- Theme bootstrap: an external classic script in <head>, before the stylesheets.
const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
const head = html.slice(0, html.indexOf('</head>'));
const themeTag = head.indexOf('<script src="/js/theme.js"></script>');
assert(themeTag >= 0, 'theme.js loads as a plain blocking script (no module, defer or async)');
assert(themeTag < head.indexOf('<link rel="stylesheet"'), 'theme.js runs before the stylesheets to avoid a flash');
assert.match(head, /<meta name="theme-color" content="#[0-9a-f]{6}">/i);

const themeSource = fs.readFileSync(path.join(PUBLIC, 'js', 'theme.js'), 'utf8');
function runTheme({stored, systemDark = false, storageThrows = false} = {}) {
  const store = new Map(stored === undefined ? [] : [['aterus-theme', stored]]);
  const listeners = [];
  const media = {matches: systemDark, addEventListener: (type, fn) => listeners.push(fn)};
  const meta = {content: '#000000', getAttribute(key) { return this[key] === undefined ? null : this[key]; },
    setAttribute(key, value) { this[key] = value; }, removeAttribute(key) { delete this[key]; }};
  const root = {dataset: {}, style: {}};
  const failing = () => { throw new Error('storage blocked'); };
  const context = {
    // The app declares one plain theme-color meta, with no media, and carries no <picture>
    // that switches on the scheme: the selectors the website uses find nothing here, which is
    // how this script keeps working for both.
    document: {
      documentElement: root,
      readyState: 'complete',
      addEventListener() {},
      querySelector: selector => (selector === 'meta[name="theme-color"]' ? meta : null),
      querySelectorAll: selector => (selector === 'meta[name="theme-color"]' ? [meta] : []),
    },
    localStorage: storageThrows ? {getItem: failing, setItem: failing}
      : {getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value))},
    matchMedia: query => { assert.equal(query, '(prefers-color-scheme: dark)'); return media; },
  };
  context.window = context;
  vm.runInNewContext(themeSource, context);
  return {root, meta, store, media, listeners, api: context.AterusTheme};
}
const DARK_META = resolve(dark, '--bg');
{
  const t = runTheme({stored: 'dark'});
  assert.equal(t.root.dataset.theme, 'dark');
  assert.equal(t.meta.content, DARK_META, 'theme-color follows the dark background');
}
{
  const t = runTheme({stored: 'light', systemDark: true});
  assert.equal(t.root.dataset.theme, 'light');
  assert.notEqual(t.meta.content, DARK_META);
}
{
  const t = runTheme({systemDark: true});
  assert.equal(t.root.dataset.theme, 'dark', 'no choice follows the system');
  assert.equal(t.api.preference(), 'system');
  t.media.matches = false;
  t.listeners.forEach(fn => fn());
  assert.equal(t.root.dataset.theme, 'light', 'system changes apply while the choice is "system"');
}
{
  const t = runTheme({stored: '<script>', systemDark: false});
  assert.equal(t.api.preference(), 'system', 'unknown stored values are ignored');
  assert.equal(t.root.dataset.theme, 'light');
  t.api.set('dark');
  assert.equal(t.store.get('aterus-theme'), 'dark');
  assert.equal(t.root.dataset.theme, 'dark');
  t.media.matches = true; t.api.set('light'); t.listeners.forEach(fn => fn());
  assert.equal(t.root.dataset.theme, 'light', 'an explicit choice ignores system changes');
  assert.throws(() => t.api.set('neon'));
  assert.deepEqual([...t.store.keys()], ['aterus-theme'], 'only the theme choice is stored');
}
{
  const t = runTheme({storageThrows: true, systemDark: true});
  assert.equal(t.root.dataset.theme, 'dark', 'blocked storage falls back to the system theme');
  t.api.set('light');
  assert.equal(t.root.dataset.theme, 'light', 'the choice still applies for this page');
}

// Opacity would silently break the contrast checked above; only disabled controls may fade.
for (const file of ['base.css', 'components.css', 'views.css']) {
  for (const [, selector, body] of read(file).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (/opacity\s*:/.test(body)) assert.match(selector.trim(), /:disabled$/, file + ': ' + selector.trim() + ' fades text below AA; use a muted colour token');
  }
}

// ---- Tight tracking scales with the type, and never so tight that letters touch.
// The wordmark is the logo and keeps its drawn spacing.
for (const file of ['base.css', 'components.css', 'views.css']) {
  for (const [, selector, body] of read(file).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (/\.wordmark/.test(selector)) continue;
    for (const [, value] of body.matchAll(/letter-spacing\s*:\s*(-[^;]+);/g)) {
      const where = file + ': ' + selector.trim() + ' letter-spacing ' + value;
      assert.match(value, /^-[\d.]+em$/, where + ' must be in em so it scales with the size');
      assert(parseFloat(value) >= -0.02, where + ' is tighter than -0.02em');
    }
  }
}

console.log('PASS: tokens meet AA in light and dark; one colour source; 16px body, 12px minimum; focus, reduced motion, 44px targets; theme bootstrap');
