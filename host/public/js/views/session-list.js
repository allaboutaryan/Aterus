// The Sessions page list: compact rows grouped as Needs you, Running and Finished (Finished
// collapses after five), relative times, a title search above ten sessions, older sessions a
// page at a time, and the Archived sheet (restore for every device, delete for the owner).
// Search runs on this device only; nothing typed in it is sent anywhere.
import {api} from '../api.js';
import {$, element, protect, setText} from '../dom.js';
import {statusChip} from '../status.js';
import {agentById, store} from '../store.js';
import {showSession} from './terminal.js';

const ACTIVE = ['running', 'viewing', 'stopping'];
const FINISHED_SHOWN = 5;
const SEARCH_FROM = 10;

// older: pages loaded after the state's newest finished sessions; boundary: the oldest of those.
const list = {older: [], more: true, expanded: false, query: '', boundary: ''};
let archived = {sessions: [], more: false};
let pendingDelete = null;
let drawnKey = '';
let refreshList = async () => {};

// After sign-out, or a new sign-in, the list starts over.
export function resetSessionList() {
  Object.assign(list, {older: [], more: true, expanded: false, query: '', boundary: ''});
  archived = {sessions: [], more: false};
  drawnKey = '';
  $('session-search').value = '';
}

// A session renamed or archived on this device changes in the loaded pages too.
export function updateListed(id, changes) {
  const index = list.older.findIndex(session => session.id === id);
  if (index < 0) return;
  if (changes) list.older[index] = {...list.older[index], ...changes};
  else list.older.splice(index, 1);
}

const cursor = session => 'before=' + encodeURIComponent(String(session.created)) + '&before_id=' + encodeURIComponent(session.id);

export function relativeTime(seconds, now = Date.now()) {
  const age = Math.max(0, now / 1000 - seconds);
  if (age < 60) return 'just now';
  if (age < 3600) return Math.floor(age / 60) + ' min ago';
  if (age < 86400) return Math.floor(age / 3600) + ' h ago';
  if (age < 2 * 86400) return 'yesterday';
  return new Date(seconds * 1000).toLocaleDateString(undefined, {month: 'short', day: 'numeric'});
}

// A session's folder as the user chose it: relative to the workspace, or the full path if outside.
export function workspaceFolder(cwd) {
  const root = (store.state?.workspace || '').replace(/\/+$/, '');
  if (!root || cwd === undefined) return cwd || '';
  const folder = cwd.replace(/\/+$/, '');
  if (folder === root) return 'Workspace root';
  return folder.startsWith(root + '/') ? folder.slice(root.length + 1) : cwd;
}

// Where a session runs, without a path: its project and the folder inside it (hosts from before
// workspaces send only the full path, shown relative to the one workspace).
export function sessionPlace(session) {
  if (session.project) return session.folder ? session.project + '/' + session.folder : session.project;
  return workspaceFolder(session.cwd);
}

const metaText = (session, now) => [agentById(session.agent)?.name || session.agent, sessionPlace(session),
  'started ' + relativeTime(session.created, now)].join(' · ');

// Amber, with a word and an icon, so colour is never the only signal.
function chipFor(session) {
  if (!session.attention) return statusChip(session.state);
  const icon = element('span', 'status-icon', '?');
  icon.setAttribute('aria-hidden', 'true');
  const chip = element('span', 'status attention');
  chip.append(icon, element('span', 'status-label', 'Needs you'));
  return chip;
}

function sessionRow(session, now, rows) {
  const row = element('button', 'session-row' + (session.attention ? ' needs-you' : ''));
  row.type = 'button';
  row.id = 'card-' + session.id;
  row.append(element('span', 'row-title', session.title), element('span', 'row-meta', metaText(session, now)), chipFor(session));
  row.onclick = protect(() => showSession(session));
  rows.set(row.id, row);
  return row;
}

function group(id, title, total, sessions, now, rows, extra = []) {
  const section = element('section', 'session-group');
  section.id = 'group-' + id;
  const heading = element('h3', 'group-title');
  heading.id = section.id + '-title';
  heading.append(element('span', '', title + ' '), element('span', 'group-count', String(total)));
  section.setAttribute('aria-labelledby', heading.id);
  section.append(heading, ...sessions.map(session => sessionRow(session, now, rows)), ...extra);
  return section;
}

// Everything known on this device: the state's sessions plus older pages, newest first.
function listed() {
  const seen = new Set();
  const all = [];
  for (const session of [...(store.state?.sessions || []), ...list.older]) {
    if (seen.has(session.id)) continue;
    seen.add(session.id);
    all.push(session);
  }
  return all.sort((a, b) => b.created - a.created);
}

// Draws the list when anything shown changed (including the minute, for relative times).
// Returns the rows by id for moving focus, or null when nothing was redrawn.
export function renderSessionList() {
  const state = store.state;
  if (!state) return null;
  const now = Date.now();
  // When newer sessions push one out of the state's window, loaded pages no longer continue it:
  // start them over, so no session falls in a gap between the two.
  const boundary = state.sessions.filter(session => !ACTIVE.includes(session.state)).at(-1)?.id || '';
  if (boundary !== list.boundary) {
    if (list.older.length) Object.assign(list, {older: [], more: true});
    list.boundary = boundary;
  }
  const all = listed();
  const query = list.query.trim();
  const key = JSON.stringify([all, list.more, list.expanded, query, state.more_sessions, state.archived_count,
    state.agents, state.workspace, Math.floor(now / 60000)]);
  if (key === drawnKey) return null;
  drawnKey = key;
  const needle = query.toLowerCase();
  const shown = needle ? all.filter(session => String(session.title).toLowerCase().includes(needle)) : all;
  const needs = shown.filter(session => session.attention);
  const running = shown.filter(session => !session.attention && ACTIVE.includes(session.state));
  const finished = shown.filter(session => !ACTIVE.includes(session.state));
  const rows = new Map();
  const sections = [];
  if (needs.length) sections.push(group('attention', 'Needs you', needs.length, needs, now, rows));
  if (running.length) sections.push(group('running', 'Running', running.length, running, now, rows));
  if (finished.length) {
    const collapsed = !needle && !list.expanded && finished.length > FINISHED_SHOWN;
    const extra = [];
    if (collapsed) {
      const more = element('button', 'link-button show-more', 'Show all ' + finished.length + ' finished');
      more.type = 'button';
      more.id = 'finished-more';
      rows.set(more.id, more);
      more.onclick = () => {
        list.expanded = true;
        renderSessionList()?.get('card-' + finished[FINISHED_SHOWN].id)?.focus();
      };
      extra.push(more);
    }
    sections.push(group('finished', 'Finished', finished.length, collapsed ? finished.slice(0, FINISHED_SHOWN) : finished, now, rows, extra));
  }
  if (needle && !shown.length) {
    const none = element('p', 'muted no-match', 'No sessions match “' + query + '”.');
    none.id = 'sessions-no-match';
    sections.push(none);
  }
  const focused = globalThis.document?.activeElement?.id || '';
  $('sessions').replaceChildren(...sections);
  $('session-count').textContent = String(all.length);
  $('session-search-box').hidden = all.length <= SEARCH_FROM && !query;
  $('empty').classList.toggle('hidden', all.length > 0);
  $('sessions-older').hidden = !(state.more_sessions && (!list.older.length || list.more));
  $('sessions-archived').hidden = !state.archived_count;
  setText($('sessions-archived'), 'Archived (' + (state.archived_count || 0) + ')');
  // Focus stays on the rebuilt control; if its session left the list, it goes to the heading.
  if (focused.startsWith('card-') || focused === 'finished-more') (rows.get(focused) || $('sessions-title')).focus();
  return rows;
}

async function loadOlder() {
  const oldest = listed().filter(session => !ACTIVE.includes(session.state)).at(-1);
  if (!oldest) return;
  const page = await api('/api/sessions?' + cursor(oldest));
  const known = new Set(listed().map(session => session.id));
  const added = page.sessions.filter(session => !known.has(session.id));
  list.older.push(...added);
  list.more = !!page.more;
  list.expanded = true;
  const rows = renderSessionList();
  if (added.length) rows?.get('card-' + added[0].id)?.focus();
  else $('sessions-title').focus();
}

// ---- Archived sheet ----

// The visible word plus the session's title, so each button's name says which session.
function labelled(className, visible, name) {
  const button = element('button', className);
  button.type = 'button';
  button.append(element('span', '', visible), element('span', 'visually-hidden', ' ' + name));
  return button;
}

function archivedItem(session, index) {
  const item = element('div', 'archived-item');
  const info = element('div', 'archived-info');
  info.append(element('span', 'row-title', session.title), element('span', 'row-meta', metaText(session, Date.now())));
  const actions = element('div', 'archived-actions');
  const restore = labelled('secondary', 'Restore', session.title);
  restore.onclick = protect(async () => {
    await api('/api/sessions/archive', {id: session.id, archived: false});
    dropArchived(session.id, index);
    await refreshList();
  }, 'archived-error');
  actions.append(restore);
  if (store.state?.owner) {
    const remove = labelled('danger-button', 'Delete', session.title);
    remove.onclick = () => askDelete(session, index);
    actions.append(remove);
  }
  item.append(info, actions);
  return item;
}

function renderArchived() {
  const items = archived.sessions.map(archivedItem);
  $('archived-list').replaceChildren(...items);
  $('archived-empty').hidden = items.length > 0;
  $('archived-more').hidden = !archived.more;
  return items;
}

// After a restore or delete, focus moves to the next item's first button, or to Close.
function dropArchived(id, index) {
  archived.sessions = archived.sessions.filter(session => session.id !== id);
  const items = renderArchived();
  const next = items[Math.min(index, items.length - 1)];
  (next?.children.at(-1).children[0] || $('archived-close')).focus();
}

async function openArchived() {
  setText($('archived-error'), '');
  archived = await api('/api/sessions?archived=1');
  renderArchived();
  if (!$('archived-dialog').open) $('archived-dialog').showModal();
}

async function moreArchived() {
  const oldest = archived.sessions.at(-1);
  if (!oldest) return;
  const page = await api('/api/sessions?archived=1&' + cursor(oldest));
  const known = new Set(archived.sessions.map(session => session.id));
  archived.sessions.push(...page.sessions.filter(session => !known.has(session.id)));
  archived.more = !!page.more;
  renderArchived();
}

function askDelete(session, index) {
  pendingDelete = {session, index};
  setText($('delete-error'), '');
  setText($('delete-text'), 'Delete “' + session.title + '”? Aterus removes its record and saved terminal output from this computer. Project files are not touched.');
  $('delete-dialog').showModal();
}

export function bindSessionList({refresh}) {
  refreshList = refresh;
  $('session-search').addEventListener('input', () => {
    list.query = String($('session-search').value || '');
    renderSessionList();
  });
  $('sessions-older').onclick = protect(loadOlder);
  $('sessions-archived').onclick = protect(openArchived);
  $('archived-more').onclick = protect(moreArchived, 'archived-error');
  $('archived-close').onclick = () => $('archived-dialog').close();
  $('delete-cancel').onclick = () => $('delete-dialog').close();
  $('delete-dialog').addEventListener('close', () => { pendingDelete = null; });
  $('delete-confirm').onclick = protect(async () => {
    if (!pendingDelete) return;
    const {session, index} = pendingDelete;
    await api('/api/sessions/delete', {id: session.id});
    $('delete-dialog').close();
    dropArchived(session.id, index);
    await refreshList();
  }, 'delete-error');
}
