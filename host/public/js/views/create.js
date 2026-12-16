// New-session sheet: agent readiness cards, a project (workspace) and a folder inside it, earlier
// sessions of the agent in that folder, and (under Advanced) a typed folder path and models.
import {api} from '../api.js';
import {CREDENTIALS_NOTE, guideNodes, installGuide, installNodes, signInGuide} from '../agent-guide.js';
import {$, element, leaveSheetEntries, openSheet, option, protect, setText, toast} from '../dom.js';
import {lastPlace, rememberPlace} from '../preferences.js';
import {agentById, readinessText, store} from '../store.js';
import {currentProject, onProjectsChanged, projectById, projects, renderProjectCards} from './projects.js';
import {showSession} from './terminal.js';
import {refresh, selectAgent} from './workspace.js';

const newSessionOption = () => option('Start a new session', '');

// Agents whose own CLI can continue a copy of a session (Claude Code, Codex, Pi).
const COPIES = new Set(['claude', 'codex', 'pi']);
export const COPY_NOTICE = 'That session was used recently or is still open on the computer, so Aterus continued a copy of it. The original is unchanged.';

// What a phone sees for an earlier session: a name the user gave, else its time; never text.
export function earlierLabel(session) {
  if (session.latest) return 'Latest session in this folder';
  let label = session.name || session.id;
  if (!session.name && typeof session.updated === 'number') {
    label = 'Session from ' + new Date(session.updated * 1000).toLocaleString([], {dateStyle: 'medium', timeStyle: 'short'});
  }
  return session.active ? label + ' · open on the computer' : label;
}

function resetEarlier() {
  $('native-session').replaceChildren(newSessionOption());
  $('resume').value = '';
  const agent = $('agent-select').value;
  $('resume-copy').checked = false;
  $('resume-copy').disabled = !COPIES.has(agent);
  $('native-status').textContent = 'Find the sessions this agent kept for this folder.';
}

async function configureAgentControls(base) {
  const agent = $('agent-select').value;
  $('model').disabled = false;
  $('resume').disabled = false;
  $('login-agent').disabled = true;
  try {
    const controls = await api('/api/agent-controls?agent=' + encodeURIComponent(agent));
    if ($('agent-select').value !== agent) return;
    $('login-agent').disabled = !controls.login;
    if (agent === 'opencode') {
      const legacy = controls.variant !== 'modern';
      $('model').disabled = legacy;
      $('resume').disabled = legacy;
      if (legacy) {
        $('model').value = '';
        $('resume').value = '';
      }
      setText($('agent-health'), base + ' · ' + (controls.notice || 'OpenCode native sessions and provider/model IDs supported'));
    }
  } catch (error) {
    if ($('agent-select').value === agent) setText($('agent-health'), error.message);
  }
}

function agentHealth() {
  const agent = agentById($('agent-select').value);
  // A live region: write only real changes, so a new folder does not re-announce the agent.
  const base = agent ? [agent.version || agent.executable, readinessText(agent)].join(' · ') : '';
  if (!(base && $('agent-health').textContent.startsWith(base))) setText($('agent-health'), base);
  // How to sign in to this agent, from the same source as the welcome page and Help.
  $('agent-signin').replaceChildren(...(!agent ? [] : agent.installed
    ? [...guideNodes(signInGuide(agent.id, agent.name)), ' ' + CREDENTIALS_NOTE]
    : installNodes(installGuide(agent.id, agent.name))));
  resetEarlier();
  $('available-models').replaceChildren();
  $('model-status').textContent = '';
  configureAgentControls(base);
}

// ---- Where the session runs: a project (workspace), then a folder inside it. Phones send the
// project's id and a relative folder and never see a path; the owner computer may also type one.
let folderRequest = 0;
const place = {project: null, folder: '', typed: ''};

const isOwner = () => !!store.state?.owner;

// The full path, for the owner computer's Folder path field only.
function folderPath(relative) {
  const root = (place.project?.path || '').replace(/(.)\/+$/, '$1');
  return relative ? root.replace(/\/$/, '') + '/' + relative : root;
}

// What is sent: a typed path, or the project and the folder inside it.
function target() {
  if (place.typed) return {cwd: place.typed};
  if (place.project?.id) return {workspace: place.project.id, folder: place.folder};
  return {cwd: folderPath(place.folder)};
}

const targetKey = () => JSON.stringify(target());

function folderItem(folder) {
  const button = element('button', 'folder-item', folder.name);
  button.type = 'button';
  button.setAttribute('aria-label', 'Open folder ' + folder.name);
  button.onclick = protect(() => browse(folder.path, true), 'folder-status');
  const item = element('li');
  item.append(button);
  return item;
}

function folderQuery(relative) {
  const id = place.project?.id;
  return '/api/folders?path=' + encodeURIComponent(relative) + (id ? '&workspace=' + encodeURIComponent(id) : '');
}

// focus: after a click, land on the new location so the replaced list never drops focus.
async function browse(relative, focus = false) {
  const request = ++folderRequest;
  let listing;
  try {
    listing = await api(folderQuery(relative));
  } catch (error) {
    if (request !== folderRequest) return;
    // One folder that will not open (removed, or a link): say so and keep browsing.
    if (relative) {
      $('folder-status').textContent = error.message;
      return;
    }
    // Browsing is unavailable (for example on Windows): the session starts in the project
    // folder, or the owner computer types the path.
    $('folder-picker').hidden = true;
    if (isOwner()) {
      $('advanced').open = true;
      $('folder-status').textContent = error.message + ' Type the folder path under Advanced.';
    } else {
      $('folder-status').textContent = error.message + ' The session starts in the project folder.';
    }
    return;
  }
  if (request !== folderRequest) return;
  const before = targetKey();
  place.folder = listing.path;
  place.typed = '';
  $('folder-picker').hidden = false;
  $('folder-current').textContent = listing.path || 'Workspace root';
  updatePlace();
  // Nothing is above the project folder. Moving focus to the location below means a hidden
  // Up button never takes focus with it.
  $('folder-up').hidden = listing.parent === null;
  $('folder-up').onclick = protect(() => browse(listing.parent, true), 'folder-status');
  $('folder-list').replaceChildren(...listing.folders.map(folderItem));
  $('folder-status').textContent = listing.folders.length
    ? (listing.truncated ? 'Showing the first ' + listing.folders.length + ' folders.' : '')
    : 'No folders inside this one.';
  if (isOwner()) $('cwd').value = folderPath(listing.path);
  if (targetKey() !== before) agentHealth();
  if (focus) $('folder-selected').focus();
}

// One compact line at the top of the sheet: where this session will run. It repeats what the
// Project and Folder fieldsets say further down, so a phone does not have to scroll to check.
function updatePlace() {
  const name = projects().length > 1 && place.project ? place.project.name : '';
  setText($('create-place-text'), [name, $('folder-current').textContent].filter(Boolean).join(' / '));
}

function drawProjectCards() {
  renderProjectCards(place.project, chosen => {
    chooseProject(chosen);
    return browse('');
  });
}

function chooseProject(project) {
  place.project = project;
  place.folder = '';
  place.typed = '';
  $('folder-project').textContent = projects().length > 1 && project ? project.name + ' · ' : '';
  if (isOwner()) $('cwd').value = folderPath('');
  drawProjectCards();
}

// The list changed (a project removed or renamed): keep the choice only if it is still listed.
export async function refreshProjects() {
  if (!$('create-dialog').open || !place.project?.id) return;
  const fresh = projectById(place.project.id);
  if (fresh) {
    place.project = fresh;
    drawProjectCards();
    return;
  }
  chooseProject(currentProject());
  await browse('');
  $('folder-status').textContent = 'That project was removed on the computer. Choose another one.';
}

// The folder this project was last used in, if it is still there. A folder that has been
// removed or renamed is nothing the user just did, so it falls back without an error.
async function openAt(relative) {
  if (relative) {
    try {
      await api(folderQuery(relative));
    } catch (_) {
      return browse('');
    }
  }
  return browse(relative);
}

export function openCreate() {
  $('create-project-search').value = '';
  $('cwd-field').hidden = !isOwner();
  chooseProject(currentProject());
  $('create-error').textContent = '';
  $('folder-status').textContent = '';
  // Open where this project was left: the agent it used, then its folder.
  const last = lastPlace(place.project?.id);
  if (last.agent) selectAgent(last.agent);
  agentHealth();
  openSheet($('create-dialog'));
  return openAt(last.folder);
}

const scope = () => 'agent=' + encodeURIComponent($('agent-select').value) + '&' + new URLSearchParams(target()).toString();
const scopeUnchanged = (agent, key) => $('agent-select').value === agent && targetKey() === key;

async function discoverSessions() {
  const agent = $('agent-select').value;
  const key = targetKey();
  $('discover-sessions').disabled = true;
  try {
    const result = await api('/api/native-sessions?' + scope());
    if (!scopeUnchanged(agent, key)) return;
    $('native-session').replaceChildren(newSessionOption(), ...result.sessions.map(s => option(earlierLabel(s), s.id)));
    const count = result.sessions.length;
    $('native-status').textContent = result.error || (count
      ? (count === 1 ? '1 earlier session' : count + ' earlier sessions') + ' found. Continuing opens it in a new Aterus terminal.'
      : 'No earlier sessions of this agent in this folder.');
  } finally {
    $('discover-sessions').disabled = false;
  }
}

async function discoverModels() {
  const agent = $('agent-select').value;
  const key = targetKey();
  $('discover-models').disabled = true;
  try {
    const result = await api('/api/models?' + scope());
    if (!scopeUnchanged(agent, key)) return;
    $('available-models').replaceChildren(...(result.items || []).map(item =>
      typeof item === 'string' ? option(item, item) : option(item.name || item.id, item.id)));
    $('model-status').textContent = result.error || (result.supported
      ? result.items.length + ' models discovered'
      : 'Automatic discovery is unavailable for this installed CLI. Enter a model ID supported by your account.');
  } finally {
    $('discover-models').disabled = false;
  }
}

async function launch(kind) {
  $('create-error').textContent = '';
  $('launch-button').disabled = true;
  $('login-agent').disabled = true;
  try {
    const request = {
      agent: $('agent-select').value, ...target(), title: $('session-title').value,
      model: $('model').value, resume: $('resume').value, kind,
    };
    const copy = $('resume-copy').checked && !$('resume-copy').disabled;
    if (request.resume && kind === 'chat') request.mode = copy ? 'fork' : 'continue';
    const session = await api('/api/sessions', request);
    // This project now opens here next time, on this device only.
    rememberPlace(place.project?.id, {agent: request.agent, folder: place.typed ? '' : place.folder});
    leaveSheetEntries();  // the session's own address goes on top of this sheet's entry
    $('create-dialog').close();
    if (session.resume_mode === 'fork' && !copy) toast(COPY_NOTICE);
    await refresh();
    await showSession(session);
  } finally {
    $('launch-button').disabled = false;
    configureAgentControls();
  }
}

export function bindCreate() {
  $('new-session').onclick = protect(openCreate, 'create-error');
  $('empty-new').onclick = protect(openCreate, 'create-error');
  $('close-create').onclick = () => $('create-dialog').close();
  $('agent-select').onchange = () => {
    $('model').value = '';
    agentHealth();
  };
  // A typed path (owner computer) takes over: the picker follows it inside the chosen project
  // and steps back outside it; the host checks it is inside one of the workspaces.
  $('cwd').onchange = protect(() => {
    const typed = $('cwd').value.trim().replace(/(.)\/+$/, '$1');
    const root = folderPath('').replace(/\/+$/, '');
    if (!typed || typed === root) return browse('');
    // Kept as typed until the picker opens it: if it cannot (missing, hidden, a link), the typed
    // path is still what is sent, and the host says why it is refused.
    place.typed = typed;
    if (root && typed.startsWith(root + '/')) return browse(typed.slice(root.length + 1));
    folderRequest++;
    $('folder-current').textContent = typed;
    updatePlace();
    $('folder-up').hidden = true;
    $('folder-list').replaceChildren();
    $('folder-status').textContent = 'The picker shows only folders inside the chosen project.';
    agentHealth();
  }, 'folder-status');
  // Change jumps to the choice that is actually on screen: the project list when there is more
  // than one project, otherwise the folder the session will start in.
  $('create-place-change').onclick = () => {
    ($('create-project-field').hidden ? $('folder-selected') : $('create-project-search')).focus();
  };
  $('create-project-search').oninput = drawProjectCards;
  onProjectsChanged(refreshProjects);
  $('discover-sessions').onclick = protect(discoverSessions, 'native-status');
  $('discover-models').onclick = protect(discoverModels, 'model-status');
  $('native-session').onchange = () => { $('resume').value = $('native-session').value; };
  $('create-form').onsubmit = protect(async event => {
    event.preventDefault();
    await launch('chat');
  }, 'create-error');
  $('login-agent').onclick = protect(() => launch('login'), 'create-error');
}
