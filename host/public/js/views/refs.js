// + File: browse or search the open session's folder and put a file or folder reference into
// the message box at the cursor. The host lists names and kinds only, never contents, sizes or
// dates; nothing is sent to the agent until Send.
import {MENTION_AGENTS, formatReference} from '../agent-guide.js';
import {api} from '../api.js';
import {$, element, setText} from '../dom.js';
import {refMention} from '../preferences.js';
import {insertAtCursor} from './session-tools.js';
import {terminalState} from './terminal.js';

const SEARCH_DELAY = 300;
const SEARCH_MIN = 2;

let sid = '';
let agent = '';
let folder = '';
let folderNext = null;
let entries = [];
// Each request takes a number; an answer is used only if no newer request was made since.
let latest = 0;
let searchTimer = 0;

const plural = (count, one, many) => count + ' ' + (count === 1 ? one : many);

function insert(path, kind) {
  const text = formatReference(agent, path, kind, refMention(agent));
  close();
  insertAtCursor(text);
}

// Folders open; files are inserted. The visible text is the name; the spoken name says what
// a tap does and, for files, which path goes in.
function entryItem(entry) {
  const item = element('li', 'ref-item');
  const button = element('button', 'ref-entry ' + entry.kind);
  button.type = 'button';
  const icon = element('span', 'ref-icon', entry.kind === 'dir' ? '▸' : '·');
  icon.setAttribute('aria-hidden', 'true');
  button.append(icon, element('span', 'ref-name', entry.name));
  if (entry.kind === 'dir') {
    button.setAttribute('aria-label', 'Open folder ' + entry.name);
    button.onclick = () => openFromList(entry.path);
  } else {
    button.setAttribute('aria-label', 'Insert ' + entry.path);
    button.onclick = () => insert(entry.path, 'file');
  }
  item.append(button);
  return item;
}

function draw(list, status) {
  entries = list;
  $('refs-list').replaceChildren(...list.map(entryItem));
  setText($('refs-status'), status);
}

// The folder actions belong to a folder listing; search results hide them.
function showFolder(path, listing = true) {
  folder = path;
  setText($('refs-path'), listing ? path || 'Session folder' : 'Search results');
  $('refs-up').hidden = !listing || !path;
  $('refs-insert-folder').hidden = !listing || !path;
}

// keep: a failed request keeps the entries already shown (a failed Show more).
async function request(url, keep = false) {
  const mine = ++latest;
  setText($('refs-error'), '');
  try {
    const result = await api(url);
    return mine === latest ? result : null;
  } catch (error) {
    if (mine === latest) {
      if (!keep) {
        draw([], '');
        $('refs-more').hidden = true;
      }
      setText($('refs-error'), error.message);
    }
    return null;
  }
}

// moved: the user opened this folder, so focus goes to its name (the tapped button is gone)
// and the status says what is there.
async function openFolder(path, {cursor = '', moved = false} = {}) {
  const url = '/api/refs?id=' + encodeURIComponent(sid) + '&path=' + encodeURIComponent(path) +
    (cursor ? '&cursor=' + encodeURIComponent(cursor) : '');
  const result = await request(url, !!cursor);
  if (!result) return;
  showFolder(result.path);
  folderNext = result.next;
  $('refs-more').hidden = !result.next;
  const shown = cursor ? [...entries, ...result.entries] : result.entries;
  const status = result.truncated ? 'This folder is large: only the first part is listed. Search to find a file.'
    : !shown.length ? 'This folder is empty.'
    : moved ? (result.path || 'Session folder') + ': ' + plural(shown.length, 'item', 'items') + '.' : '';
  draw(shown, status);
  if (moved) $('refs-path').focus();
}

function openFromList(path) {
  if ($('refs-search').value) {
    clearTimeout(searchTimer);
    $('refs-search').value = '';
  }
  return openFolder(path, {moved: true});
}

async function search(text) {
  const result = await request('/api/refs/search?id=' + encodeURIComponent(sid) + '&q=' + encodeURIComponent(text));
  if (!result) return;
  showFolder(folder, false);
  $('refs-more').hidden = true;
  const list = result.matches.map(match => ({...match, name: match.path}));
  const status = (list.length ? plural(list.length, 'match', 'matches') : 'No matches') +
    (result.partial ? '. More may exist: type more of the name.' : '.');
  draw(list, status);
}

// Under two characters there is nothing to search: the folder comes back.
function searchChanged() {
  clearTimeout(searchTimer);
  const text = String($('refs-search').value || '').trim();
  searchTimer = setTimeout(() => {
    if (text.length >= SEARCH_MIN) search(text);
    else openFolder(folder);
  }, SEARCH_DELAY);
}

// Any way the sheet closes (Close, a pick, Escape, leaving the session) drops pending work.
function forget() {
  clearTimeout(searchTimer);
  latest++;
}

function close() {
  forget();
  $('refs-dialog').close();
}

function modeNote() {
  const known = MENTION_AGENTS.find(item => item.id === agent);
  return known && refMention(agent)
    ? '@ mentions are on for ' + known.name + ': the agent reads a picked file into its conversation.'
    : 'Inserts the path only. The agent opens the file when it needs to.';
}

async function open() {
  const selected = terminalState.selected;
  if (!selected) return;
  forget();
  sid = selected.id;
  agent = selected.agent;
  folderNext = null;
  $('refs-search').value = '';
  setText($('refs-mode'), modeNote());
  draw([], '');
  showFolder('');
  $('refs-more').hidden = true;
  if (!$('refs-dialog').open) $('refs-dialog').showModal();
  await openFolder('');
}

export function bindRefs() {
  $('ref-open').onclick = open;
  $('refs-close').onclick = close;
  $('refs-search').oninput = searchChanged;
  $('refs-up').onclick = () => openFolder(folder.split('/').slice(0, -1).join('/'), {moved: true});
  $('refs-insert-folder').onclick = () => insert(folder, 'dir');
  $('refs-more').onclick = () => (folderNext ? openFolder(folder, {cursor: folderNext}) : undefined);
  // Back to + File when the sheet closes without a choice (Close or Escape).
  $('refs-dialog').addEventListener('close', () => {
    forget();
    if (document.activeElement !== $('terminal-input')) $('ref-open').focus();
  });
}
