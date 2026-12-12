// App shell markup and layout rules: landmarks, navigation, Help/Settings and no
// floating controls over content. Static checks of index.html and the stylesheets.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PUBLIC = path.join(__dirname, '../public');
const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
const css = ['base.css', 'components.css', 'views.css']
  .map(file => [file, fs.readFileSync(path.join(PUBLIC, 'css', file), 'utf8')]);
const count = pattern => (html.match(pattern) || []).length;

// Landmarks: one main, one labelled primary navigation, a banner header.
assert.equal(count(/<main[\s>]/g), 1, 'exactly one <main>');
// The sign-in screen replaces the app shell, so it is the main landmark while it shows.
assert.match(html, /<div id="auth" class="auth hidden" role="main" aria-labelledby="auth-title">/);
assert.match(html, /<h1 id="auth-title">/);
assert.equal(count(/<nav [^>]*aria-label="Main"/g), 1, 'one labelled main navigation');
assert.match(html, /<header[\s>]/);

// Session page: the terminal is a named group with usage help; the view switches say which is on.
assert.match(html, /<div id="output" role="group" aria-label="Interactive terminal" aria-describedby="output-help">/);
assert.match(html, /<p id="output-help"[^>]*>[^<]*screen reader mode[^<]*Settings/);
assert.match(html, /<button id="show-output" type="button" class="tab active" aria-pressed="true">/);
assert.match(html, /<button id="show-files" type="button" class="tab" aria-pressed="false">/);
assert.match(html, /<dialog id="handoff-dialog" class="sheet" aria-labelledby="handoff-title">/);
assert.match(html, /<h2 id="handoff-title">/);
assert.match(css.find(([file]) => file === 'views.css')[1], /#output:focus-within \{\s*outline: 2px solid var\(--focus\);/,
  'the terminal shows where keyboard focus is');

// Counts carry their own labels so the plural can follow the number.
assert.match(html, /<span id="active-count">0<\/span> <span id="active-label">live sessions<\/span>/);
assert.match(html, /<span id="agent-count">0<\/span> <span id="agent-label">agents installed<\/span>/);
assert.doesNotMatch(css.find(([file]) => file === 'views.css')[1], /\.summary>div>span/, 'only the numbers are large, not their labels');
// The install banner never covers the session page, on any screen size.
assert.match(css.find(([file]) => file === 'views.css')[1],
  /body:has\(#session-page:not\(\[hidden\]\)\) #install-banner \{\s*display: none;/);

// Devices: confirm before revoking, a labelled rename dialog, a status line for outcomes,
// and a badge on the Devices link for phones waiting for approval.
assert.match(html, /<dialog id="revoke-dialog" aria-labelledby="revoke-title" aria-describedby="revoke-text">/);
assert.match(html, /<button id="revoke-cancel" type="button" class="secondary" autofocus>Keep access<\/button>/);
assert.match(html, /<button id="revoke-confirm" type="button" class="danger-button">Revoke access<\/button>/);
assert.match(html, /<dialog id="rename-dialog" aria-labelledby="rename-title">/);
assert.match(html, /<input id="rename-input" maxlength="40"[^>]*required/);
assert.match(html, /<p id="devices-status"[^>]*role="status"/);
assert.match(html, /<h2 id="devices-list-title" tabindex="-1">/);
assert.match(html, /<span id="devices-badge" class="nav-badge" hidden><\/span><\/a>/);
assert.match(html, /<section id="phone-setup" class="phone-setup" aria-labelledby="phone-setup-title" data-state="off" hidden>/);
assert.match(html, /<ol class="pair-steps">/);

// Navigation: real links to every top-level route, with an icon hidden from screen readers.
for (const route of ['sessions', 'devices', 'help', 'settings', 'workspaces']) {
  const link = html.match(new RegExp(`<a [^>]*id="nav-${route}"[^>]*>([\\s\\S]*?)</a>`));
  assert(link, 'nav link for ' + route);
  assert.match(link[0], new RegExp(`href="#/${route}"`));
  assert.match(link[0], new RegExp(`data-route="${route}"`));
  assert.match(link[1], /<span aria-hidden="true">[^<]+<\/span>/, route + ' icon is decorative');
  assert.match(link[1], /<span>[A-Z][a-z]+<\/span>/, route + ' has a visible text label');
}
assert.doesNotMatch(html, /id="(workspace|devices)-nav"/, 'buttons are replaced by links');

// Every page has a focusable heading for focus management.
for (const page of ['sessions', 'devices', 'help', 'settings', 'welcome', 'workspaces']) {
  assert.match(html, new RegExp(`<section id="${page}-page"`), page + ' page');
  assert.match(html, new RegExp(`<h1 id="${page}-title" tabindex="-1"`), page + ' heading can take focus');
}

// Help: where things run, and where to get help.
const help = html.slice(html.indexOf('<section id="help-page"'), html.indexOf('</section>', html.indexOf('<section id="help-page"')));
// Outbound help links open in a new tab without giving the new page a handle back.
assert.match(help, /<a href="https:\/\/github\.com\/allaboutaryan\/Aterus\/issues" target="_blank" rel="noopener noreferrer">/);
assert.match(help, /<a href="https:\/\/aterus\.onrender\.com\/" target="_blank" rel="noopener noreferrer">/);
assert.match(help, /run on this computer/i);
// The owner can reopen the welcome; the link starts hidden and the owner check reveals it.
assert.match(help, /<p id="help-welcome" hidden><a href="#\/welcome">Open the welcome guide<\/a>/);
// Sign-in guidance is filled from the shared source, never written twice.
assert.match(help, /<p id="help-credentials"><\/p>\s*<ul id="help-agents" class="guide-list"><\/ul>/);
// Pairing copy matches the typed-code flow.
assert.doesNotMatch(html, /compare its verification code/);
assert.match(help, /type the 6-digit code/);

// Welcome: owner only (no nav link), Skip always available, next steps, guidance slots.
assert.doesNotMatch(html, /id="nav-welcome"/, 'the welcome page has no nav link');
const welcome = html.slice(html.indexOf('<section id="welcome-page"'), html.indexOf('</section>', html.indexOf('<section id="welcome-page"')));
assert.match(welcome, /^<section id="welcome-page" aria-labelledby="welcome-title" hidden>/);
// Guided setup: five steps, each its own panel, with a count and a bar that is decoration only.
assert.match(welcome, /<div class="wizard" id="welcome-wizard" data-step="intro">/);
assert.match(welcome, /<p class="eyebrow" id="welcome-count">Step 1 of 5<\/p>/);
assert.match(welcome, /<div class="wizard-bar"><span class="wizard-bar-fill"><\/span><\/div>/);
assert.match(welcome, /<h1 id="welcome-title" tabindex="-1">/, 'one heading, renamed per step, for focus to land on');
for (const step of ['intro', 'folder', 'agent', 'phone', 'done']) {
  assert.match(welcome, new RegExp('<div id="welcome-' + step + '" class="wizard-step" hidden>'), step + ' is a step panel');
}
assert.equal(welcome.match(/class="wizard-step"/g).length, 5, 'five steps, no more');
assert.doesNotMatch(welcome, /id="welcome-workspace"/, 'the setup steps name folders, never a path');
assert.match(welcome, /<a href="#\/workspaces">Workspaces<\/a>/, 'more folders are added under Workspaces');
// A way out on every step, and it is the last thing in the page, not competing with the task.
assert.match(welcome, /<button id="welcome-skip" type="button" class="link-button">Already set up\? Skip setup<\/button>/);
assert(welcome.indexOf('id="welcome-skip"') > welcome.indexOf('id="welcome-done"'), 'the way out comes after the steps');

// Workspaces (Phase 16): an owner-only nav link, the computer's folder dialog or a typed path,
// a confirmation before removing, and the project switcher in the top bar.
assert.match(html, /<a class="nav" id="nav-workspaces" href="#\/workspaces" data-route="workspaces" hidden>/);
assert.match(html, /<button id="workspace-choose" type="button" class="primary">Add folder…<\/button>/);
assert.match(html, /<label for="workspace-input">Or type a folder path<\/label>/);
assert.match(html, /<p id="workspace-status" class="muted" role="status"><\/p>/);
assert.match(html, /<p id="workspace-error" class="form-error" role="alert"><\/p>/);
assert.match(html, /<dialog id="workspace-remove-dialog" aria-labelledby="workspace-remove-title" aria-describedby="workspace-remove-text">/);
assert.match(html, /<button id="workspace-remove-cancel" type="button" class="secondary" autofocus>Keep it<\/button>/);
assert.match(html, /<button id="project-switch" type="button" class="project-switch" hidden>/);
assert.match(html, /<dialog id="project-dialog" class="menu-sheet" aria-labelledby="project-title">/);
assert.match(html, /<label class="visually-hidden" for="create-project-search">Find a project by name<\/label>/);
assert.doesNotMatch(html, /<input id="cwd"[^>]*required/, 'phones have no typed path to fill in');
assert.match(welcome, /<ul id="welcome-agents" class="guide-list"><\/ul>/);
assert.match(welcome, /<p id="welcome-error" class="form-error" role="alert"><\/p>/);
// The folder step: the computer's own dialog, or a typed path, with its own labelled field.
assert.match(welcome, /<button id="welcome-choose" type="button" class="secondary">Choose a folder…<\/button>/);
assert.match(welcome, /<label for="welcome-folder-input">Or type the full path of a folder on this computer<\/label>/);
assert.match(welcome, /<p id="welcome-folder-status" class="muted" role="status"><\/p>/);
// Pairing is not described on the phone step, it happens there: the step is an empty host that
// the one pairing panel moves into, and the Devices page keeps the place it moves back to.
assert.match(welcome, /<div id="welcome-phone-host"><\/div>/);
assert.match(html, /<div id="devices-phone-home">\s*<section id="phone-setup"/);
assert.match(welcome, /<p id="welcome-folder-error" class="form-error" role="alert"><\/p>/);
// One forward action per step, each starting hidden except the first.
assert.match(welcome, /<button id="welcome-back" type="button" class="secondary" hidden>Back<\/button>/);
assert.match(welcome, /<button id="welcome-next" type="button" class="primary">Get started<\/button>/);
assert.match(welcome, /<button id="welcome-start" type="button" class="primary" hidden>Start your first session<\/button>/);
assert.match(welcome, /<button id="welcome-skip-step" type="button" class="link-button" hidden>Skip for now<\/button>/);
assert.match(welcome, /<p id="welcome-next-error" class="form-error" role="alert"><\/p>/);
// New session: the selected agent's sign-in guidance, next to the Sign in button.
assert.match(html, /<p id="agent-signin" class="muted"><\/p>/);

// Settings: theme, terminal text size (12-16), install guidance and sign out.
const settingsStart = html.indexOf('<section id="settings-page"');
const settings = html.slice(settingsStart, html.indexOf('<dialog', settingsStart));
for (const value of ['system', 'light', 'dark']) assert.match(settings, new RegExp(`<input type="radio" name="theme" value="${value}"`));
const sizes = [...settings.matchAll(/<option value="(\d+)"/g)].map(m => Number(m[1]));
assert.deepEqual(sizes, [12, 13, 14, 15, 16], 'terminal sizes 12 to 16');
assert.match(settings, /id="pwa-install"/, 'install guidance lives in Settings');
assert.match(settings, /id="logout"/);

// Notices sit in the page flow, before the app, never as a floating control.
assert.doesNotMatch(html, /pwa-tools/, 'the floating install control is gone');
const notices = html.indexOf('id="app-notices"');
// Notices open the main column, after the sticky sidebar, so they never push the
// full-height sidebar (and its bottom text) below the screen.
const mainStart = html.indexOf('<main id="main">'), headerStart = html.indexOf('<header>', mainStart);
assert(notices > mainStart && notices < headerStart, 'notices are the first thing in <main>');
for (const id of ['connection-banner', 'pwa-update', 'install-banner']) {
  const at = html.indexOf(`id="${id}"`);
  assert(at > notices && at < headerStart, id + ' is inside the notices region');
}
assert.match(html, /id="install-banner"[^>]*hidden/, 'the install banner starts hidden');
assert.match(html, /id="install-dismiss"/, 'the install banner can be dismissed');

// Only these may leave the page flow: the phone tab bar, the toast and the phone session
// page that fills the visible screen (fixed), and the desktop sidebar (sticky).
// The New session sheet's own actions are the one addition: they stick to the bottom of the
// dialog that scrolls them, over that dialog and never over the page, so Start stays reachable
// on a phone without scrolling past the whole form. Everything else stays in the flow.
const ALLOWED = {'.app-nav': 'fixed', '#toast': 'fixed', '#session-page': 'fixed', 'aside': 'sticky',
  '.sheet .form-actions': 'sticky'};
for (const [file, source] of css) {
  const rules = source.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g);
  for (const [, selector, body] of rules) {
    const position = body.match(/position:\s*(fixed|sticky)/);
    if (!position) continue;
    for (const one of selector.split(',').map(s => s.trim())) {
      assert.equal(ALLOWED[one], position[1], `${file}: ${one} must not float over content`);
    }
  }
  assert.doesNotMatch(source, /\.pwa-tools/, file + ' has no floating install styles');
}

// Session page: a full page, not a modal. Back says it keeps the agent running; End asks first.
const session = html.match(/<section id="session-page"[^>]*>([\s\S]*?)<\/section>\s*<section id="help-page"/);
assert(session, 'the session page sits with the other pages in <main>');
assert.match(session[0], /^<section id="session-page"[^>]*aria-labelledby="session-heading"[^>]*hidden/);
assert.match(session[1], /<h1 id="session-heading" tabindex="-1">/);
// Its name is "Sessions" everywhere; phones show only the arrow, the word stays for screen readers.
assert.match(session[1], /<button id="close-terminal" type="button"[^>]*><span aria-hidden="true">←<\/span> <span class="back-label">Sessions<\/span><\/button>/);
assert.match(session[1], /keeps the agent running/);
assert.match(session[1], /id="terminal-status"[^>]*role="status"/);
assert.match(session[1], /class="terminal-controls" role="group" aria-label="Terminal keys"/);
assert.doesNotMatch(html, /id="terminal-dialog"/, 'the session is no longer a modal dialog');
const end = html.match(/<dialog id="end-dialog"[\s\S]*?<\/dialog>/);
assert(end, 'End session has a confirmation dialog');
assert.match(end[0], /<button id="end-cancel"[^>]*autofocus>Keep running<\/button>/, 'the safe choice has focus');
assert.match(end[0], /id="end-confirm"/);

// Phone: the tab bar steps aside on the session page and while the keyboard is open.
const views = css.find(([file]) => file === 'views.css')[1];
const phone = [...views.matchAll(/@media \(max-width: 640px\) \{([\s\S]*?)\n\}/g)].map(match => match[1]).join('\n');
assert.match(phone, /body:has\(#session-page:not\(\[hidden\]\)\) aside,\s*body:has\(#session-page:not\(\[hidden\]\)\) main > header \{\s*display: none;/,
  'the sidebar and header leave the tab order behind the phone session page');
assert.match(phone, /body:has\(#session-page:not\(\[hidden\]\)\) \.app-nav,\s*:root\[data-keyboard="open"\] \.app-nav \{\s*display: none;/,
  'tab bar hidden on the session page and with the keyboard open');

// Each page starts with its heading, so focus after navigation lands at the top.
assert(html.indexOf('id="devices-title"') < html.indexOf('id="phone-setup"'), 'Devices heading comes before phone setup');
console.log('PASS: shell landmarks, nav links with aria-hidden icons, focusable page headings, Help and Settings content, in-flow notices, no floating controls');
