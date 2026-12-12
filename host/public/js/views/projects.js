// Projects: the folders the owner lets agents use (workspaces). Every device picks the project
// it works in from the top bar; phones see names only. The owner computer adds, pins and removes
// folders on the Workspaces page (#/workspaces). Sessions that are running keep their own folder.
import {api} from '../api.js';
import {$, element, openSheet, protect, setText} from '../dom.js';
import {onRoute} from '../router.js';
import {store} from '../store.js';

const KEY = 'aterus-project';
const CARDS = 6;
const changeWatchers = [];
const listWatchers = [];
let listDrawn = '';

// Called when the host's list of workspaces changes (added, removed, pinned or renamed).
export function onProjectsChanged(watcher) {
  listWatchers.push(watcher);
}

// The listed workspaces. A host from before workspaces has one: the folder it started with.
export function projects(state = store.state) {
  if (Array.isArray(state?.workspaces)) return state.workspaces;
  return state?.workspace
    ? [{id: '', name: 'Workspace', path: state.workspace, default: true, pinned: false, used: null, missing: false}]
    : [];
}

function savedProject() {
  try { return localStorage.getItem(KEY) || ''; } catch (_) { return ''; }
}

// The project this device works in: the one chosen here, else the folder Aterus started with.
export function currentProject(state = store.state) {
  const list = projects(state);
  const usable = list.filter(item => !item.missing);
  const saved = savedProject();
  return usable.find(item => item.id && item.id === saved) || usable.find(item => item.default) || usable[0] || list[0] || null;
}

// Where to start a session in this device's project, at its top folder: its id (phones never
// get paths), or the path on a host from before workspaces.
export function projectPlace(state = store.state) {
  const current = currentProject(state);
  return current?.id ? {workspace: current.id, folder: ''} : {cwd: current?.path || state?.workspace};
}

export function projectById(id, state = store.state) {
  return projects(state).find(item => item.id === id) || null;
}

export function onProjectChange(watcher) {
  changeWatchers.push(watcher);
}

export function setProject(id) {
  try { localStorage.setItem(KEY, id); } catch (_) {}
  renderProjectSwitch();
  for (const watcher of changeWatchers) watcher(currentProject());
}

// Pinned first, then the most recently used (the host's order). With a search, every match.
export function matching(query, state = store.state, limit = Infinity) {
  const text = String(query || '').trim().toLocaleLowerCase();
  const list = projects(state);
  const found = text ? list.filter(item => item.name.toLocaleLowerCase().includes(text)) : list;
  return found.slice(0, limit);
}

export function projectNote(item) {
  return [item.pinned ? 'Pinned' : '', item.default ? 'Started with' : '', item.missing ? 'Missing on the computer' : '']
    .filter(Boolean).join(' · ');
}

// ---- Top bar: the current project; tapping it opens the switcher.

export function renderProjectSwitch() {
  const current = currentProject();
  $('project-switch').hidden = !current;
  setText($('project-name'), current ? current.name : '');
  setText($('workspace-path'), current ? current.name : '');
}

function optionButton(item, current, choose) {
  const button = element('button', 'project-option');
  button.type = 'button';
  button.disabled = !!item.missing;
  button.setAttribute('aria-pressed', String(!!current && item.id === current.id));
  const note = projectNote(item);
  button.append(element('span', 'project-option-name', item.name), ...(note ? [element('span', 'project-option-note', note)] : []));
  button.onclick = () => choose(item);
  const row = element('li');
  row.append(button);
  return row;
}

function renderSwitcher() {
  const current = currentProject();
  const found = matching($('project-search').value);
  $('project-options').replaceChildren(...found.map(item => optionButton(item, current, chosen => {
    setProject(chosen.id);
    $('project-dialog').close();
  })));
  setText($('project-search-status'), found.length ? '' : 'No project has that name.');
  $('project-manage').hidden = !store.state?.owner;
}

export function openSwitcher() {
  $('project-search').value = '';
  renderSwitcher();
  openSheet($('project-dialog'));
}

// ---- New session: project cards (pinned and recent), with a search over all of them.

export function renderProjectCards(selected, choose) {
  const query = $('create-project-search').value;
  const found = matching(query, store.state, query.trim() ? Infinity : CARDS);
  // The selected project stays visible even when it is not among the first cards.
  if (selected && !query.trim() && !found.some(item => item.id === selected.id)) found.push(selected);
  $('create-projects').replaceChildren(...found.map(item => optionButton(item, selected, choose)));
  setText($('create-project-status'), found.length ? '' : 'No project has that name.');
  $('create-project-field').hidden = projects().length < 2;
}

// ---- Workspaces page (owner computer only).

function workspaceRow(item) {
  const row = element('li', 'workspace-row');
  const text = element('div', 'workspace-text');
  const path = element('code', 'workspace-path', item.path || '');
  const note = projectNote(item);
  text.append(element('strong', '', item.name), path, ...(note ? [element('span', 'workspace-note', note)] : []));
  const pin = element('button', 'secondary', item.pinned ? 'Unpin' : 'Pin');
  pin.type = 'button';
  pin.setAttribute('aria-label', (item.pinned ? 'Unpin ' : 'Pin ') + item.name);
  pin.onclick = protect(async () => {
    applyList(await api('/api/workspaces/pin', {id: item.id, pinned: !item.pinned}));
    setText($('workspace-status'), item.name + (item.pinned ? ' unpinned.' : ' pinned.'));
  }, 'workspace-error');
  const actions = element('div', 'workspace-actions');
  actions.append(pin);
  if (!item.default) {
    const remove = element('button', 'secondary', 'Remove');
    remove.type = 'button';
    remove.setAttribute('aria-label', 'Remove ' + item.name);
    remove.onclick = () => askRemove(item);
    actions.append(remove);
  }
  row.append(text, actions);
  return row;
}

let removing = null;

function askRemove(item) {
  removing = item;
  setText($('workspace-error'), '');
  $('workspace-remove-text').textContent = 'Agents will no longer be able to start in ' + item.name
    + '. Ended sessions there are hidden until you add it again. Nothing in the folder is changed.';
  openSheet($('workspace-remove-dialog'));
}

function applyList(result) {
  if (store.state) store.state.workspaces = result.workspaces;
  renderWorkspaces();
  renderProjectSwitch();
}

export function renderWorkspaces() {
  const owner = !!store.state?.owner;
  $('workspace-owner').hidden = !owner;
  $('workspace-phone').hidden = owner;
  if (!owner) return;
  // Windows has no folder dialog Aterus can open: the path is typed.
  $('workspace-choose').hidden = /^win/.test(store.state?.platform || '');
  $('workspace-list').replaceChildren(...projects().map(workspaceRow));
}

async function addTyped(event) {
  event.preventDefault();
  setText($('workspace-error'), '');
  const path = $('workspace-input').value.trim();
  if (!path) {
    setText($('workspace-error'), 'Type the full path of a folder on this computer.');
    return;
  }
  const result = await api('/api/workspaces/add', {path});
  $('workspace-input').value = '';
  applyList(result);
  setText($('workspace-status'), result.workspace.name + ' added.');
}

async function choose() {
  setText($('workspace-error'), '');
  setText($('workspace-status'), 'Choose a folder in the window that opened on this computer…');
  $('workspace-choose').disabled = true;
  try {
    const result = await api('/api/workspaces/choose', {});
    applyList(result);
    setText($('workspace-status'), result.cancelled ? 'No folder was added.' : result.workspace.name + ' added.');
  } catch (error) {
    setText($('workspace-status'), '');
    throw error;
  } finally {
    $('workspace-choose').disabled = false;
  }
}

export function bindProjects() {
  $('project-switch').onclick = openSwitcher;
  $('project-close').onclick = () => $('project-dialog').close();
  $('project-search').oninput = renderSwitcher;
  $('project-manage').onclick = () => $('project-dialog').close();
  $('workspace-choose').onclick = protect(choose, 'workspace-error');
  $('workspace-form').onsubmit = protect(addTyped, 'workspace-error');
  $('workspace-remove-cancel').onclick = () => $('workspace-remove-dialog').close();
  $('workspace-remove-confirm').onclick = protect(async () => {
    const item = removing;
    $('workspace-remove-dialog').close();
    if (!item) return;
    applyList(await api('/api/workspaces/remove', {id: item.id}));
    setText($('workspace-status'), item.name + ' removed.');
  }, 'workspace-error');
  store.stateHooks.push(state => {
    $('nav-workspaces').hidden = !state.owner;
    // A project chosen here that is no longer listed is forgotten.
    const saved = savedProject();
    if (saved && Array.isArray(state.workspaces) && !state.workspaces.some(item => item.id === saved)) {
      try { localStorage.removeItem(KEY); } catch (_) {}
    }
    renderProjectSwitch();
    const key = JSON.stringify(state.workspaces || null);
    if (key !== listDrawn) {
      listDrawn = key;
      if ($('project-dialog').open) renderSwitcher();
      for (const watcher of listWatchers) watcher();
    }
    if (!$('workspaces-page').hidden) renderWorkspaces();
  });
  onRoute('workspaces', renderWorkspaces);
}
