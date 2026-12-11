// Hash routes for the app shell: #/sessions, #/sessions/:id, #/devices, #/help, #/settings,
// #/workspaces (its nav link is the owner computer's), and #/welcome plus its guided setup steps
// #/welcome/folder, /agent, /phone and /done (owner only; no nav link). Only those four step
// names are routes, so a made-up one redirects like any other unknown address.
// Secret fragments (#owner=…, #pair=…) are never routes: auth.js strips them first.
import {pageTitle} from './attention.js';
import {$} from './dom.js';

const PAGES = {sessions: 'Sessions', session: 'Session', devices: 'Devices', help: 'Help', settings: 'Settings',
  workspaces: 'Workspaces', welcome: 'Welcome'};
// The session page's heading; every other page uses <page>-title.
const HEADINGS = {session: 'session-heading'};
// The nav link marked current for each page.
const NAV = {session: 'sessions'};
const SECRET = /(^#|&)(owner|pair)=/;
// The guided setup steps that have an address of their own; the first step is plain #/welcome.
export const WELCOME_STEPS = ['folder', 'agent', 'phone', 'done'];
const handlers = {};
const watchers = [];
let started = false;
let lastHash = null;

export function parse(hash) {
  if (SECRET.test(hash)) return null;
  const match = /^#\/(sessions|devices|help|settings|workspaces|welcome)(?:\/([A-Za-z0-9_-]{1,64}))?\/?$/.exec(hash);
  if (!match) return {name: 'sessions', params: {}, redirect: true};
  if (!match[2]) return {name: match[1], params: {}};
  if (match[1] === 'sessions') return {name: 'session', params: {id: match[2]}};
  if (match[1] === 'welcome' && WELCOME_STEPS.includes(match[2])) return {name: 'welcome', params: {step: match[2]}};
  return {name: 'sessions', params: {}, redirect: true};
}

export function onRoute(name, handler) {
  handlers[name] = handler;
}

// Runs before the route's own handler on every render, e.g. to close a session view.
export function onEveryRoute(watcher) {
  watchers.push(watcher);
}

// Show one top-level page, mark its nav link and, after a navigation, move focus to its heading.
function showPage(page, focus) {
  for (const name of Object.keys(PAGES)) $(name + '-page').hidden = name !== page;
  const nav = NAV[page] || page;
  document.querySelectorAll('[data-route]').forEach(link => {
    if (link.dataset.route === nav) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  $('page-name').textContent = PAGES[page];
  pageTitle(PAGES[page] + ' · Aterus');
  if (focus) focusHeading(page);
}

function focusHeading(page) {
  $(HEADINGS[page] || page + '-title').focus();
}

export function render(navigation = false) {
  const route = parse(location.hash);
  if (!route) return;
  if (route.redirect) history.replaceState(null, '', location.pathname + location.search + '#/sessions');
  lastHash = location.hash;
  showPage(route.name, false);
  // A watcher returns true when it has placed focus itself (e.g. back on a session card).
  let focused = false;
  for (const watcher of watchers) focused = watcher(route) === true || focused;
  // Handlers run first so the heading has its text (e.g. a session title) when focused.
  handlers[route.name]?.(route.params);
  // A handler may redirect (an unknown session goes back to the list): focus where we ended up.
  if (navigation && !focused) focusHeading(parse(location.hash)?.name || route.name);
}

function onNavigate() {
  if (location.hash !== lastHash) render(true);
}

export function startRouter() {
  if (!started) {
    started = true;
    window.addEventListener('hashchange', onNavigate);
    window.addEventListener('popstate', onNavigate);
  }
  render();
}

// Show a page without a route change, e.g. the session page opened from a card.
export function showView(page, {focus = false} = {}) {
  showPage(page, focus);
}

export function currentHash() {
  return typeof location === 'undefined' ? '' : location.hash;
}

// Record the current view in the address bar without running its handler again,
// for example when a session opens from a card or closes from its own button.
export function reflect(hash, {replace = false} = {}) {
  if (typeof history === 'undefined' || location.hash === hash) return;
  if (replace) history.replaceState(null, '', location.pathname + location.search + hash);
  else history.pushState(null, '', location.pathname + location.search + hash);
  lastHash = location.hash;
}
