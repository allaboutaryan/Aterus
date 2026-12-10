// New-session sheet: agent readiness cards, a workspace folder picker, earlier sessions of the
// agent in that folder, and (under Advanced) a typed folder path and models, then launch.
import {api} from '../api.js';
import {CREDENTIALS_NOTE, guideNodes, installGuide, installNodes, signInGuide} from '../agent-guide.js';
import {$, element, option, protect, setText, toast} from '../dom.js';
import {agentById, readinessText, store} from '../store.js';
import {showSession} from './terminal.js';
import {refresh} from './workspace.js';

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

// ---- Folder picker: browses visible folders inside the workspace; relative paths only.
let folderRequest = 0;

function folderPath(relative) {
  const root = store.state.workspace.replace(/\/+$/, '');
  return relative ? root + '/' + relative : store.state.workspace;
}

function folderItem(folder) {
  const button = element('button', 'folder-item', folder.name);
  button.type = 'button';
  button.setAttribute('aria-label', 'Open folder ' + folder.name);
  button.onclick = protect(() => browse(folder.path, true), 'folder-status');
  const item = element('li');
  item.append(button);
  return item;
}

// focus: after a click, land on the new location so the replaced list never drops focus.
async function browse(relative, focus = false) {
  const request = ++folderRequest;
  let listing;
  try {
    listing = await api('/api/folders?path=' + encodeURIComponent(relative));
  } catch (error) {
    if (request !== folderRequest) return;
    // One folder that will not open (removed, or a link): say so and keep browsing.
    if (relative) {
      $('folder-status').textContent = error.message;
      return;
    }
    // Browsing is unavailable (for example on Windows): fall back to typing the path.
    $('folder-picker').hidden = true;
    $('advanced').open = true;
    $('folder-status').textContent = error.message + ' Type the folder path under Advanced.';
    return;
  }
  if (request !== folderRequest) return;
  $('folder-picker').hidden = false;
  $('folder-current').textContent = listing.path || 'Workspace root';
  // Nothing is above the workspace root. Moving focus to the location below means a hidden
  // Up button never takes focus with it.
  $('folder-up').hidden = listing.parent === null;
  $('folder-up').onclick = protect(() => browse(listing.parent, true), 'folder-status');
  $('folder-list').replaceChildren(...listing.folders.map(folderItem));
  $('folder-status').textContent = listing.folders.length
    ? (listing.truncated ? 'Showing the first ' + listing.folders.length + ' folders.' : '')
    : 'No folders inside this one.';
  const cwd = folderPath(listing.path);
  if ($('cwd').value !== cwd) {
    $('cwd').value = cwd;
    agentHealth();
  }
  if (focus) $('folder-selected').focus();
}

export function openCreate() {
  $('cwd').value = store.state.workspace;
  $('create-error').textContent = '';
  $('folder-status').textContent = '';
  agentHealth();
  $('create-dialog').showModal();
  return browse('');
}

const scope = () => 'agent=' + encodeURIComponent($('agent-select').value) + '&cwd=' + encodeURIComponent($('cwd').value);
const scopeUnchanged = (agent, cwd) => $('agent-select').value === agent && $('cwd').value === cwd;

async function discoverSessions() {
  const agent = $('agent-select').value;
  const cwd = $('cwd').value;
  $('discover-sessions').disabled = true;
  try {
    const result = await api('/api/native-sessions?' + scope());
    if (!scopeUnchanged(agent, cwd)) return;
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
  const cwd = $('cwd').value;
  $('discover-models').disabled = true;
  try {
    const result = await api('/api/models?' + scope());
    if (!scopeUnchanged(agent, cwd)) return;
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
      agent: $('agent-select').value, cwd: $('cwd').value, title: $('session-title').value,
      model: $('model').value, resume: $('resume').value, kind,
    };
    const copy = $('resume-copy').checked && !$('resume-copy').disabled;
    if (request.resume && kind === 'chat') request.mode = copy ? 'fork' : 'continue';
    const session = await api('/api/sessions', request);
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
  // A typed path takes over: the picker follows it inside the workspace and steps back outside it.
  $('cwd').onchange = protect(() => {
    const typed = $('cwd').value.trim().replace(/(.)\/+$/, '$1');
    const root = store.state.workspace.replace(/\/+$/, '');
    if (!typed || typed === root) return browse('');
    if (typed.startsWith(root + '/')) return browse(typed.slice(root.length + 1));
    folderRequest++;
    $('folder-current').textContent = typed || 'Workspace root';
    $('folder-up').hidden = true;
    $('folder-list').replaceChildren();
    $('folder-status').textContent = 'The picker shows only folders inside the workspace.';
    agentHealth();
  }, 'folder-status');
  $('discover-sessions').onclick = protect(discoverSessions, 'native-status');
  $('discover-models').onclick = protect(discoverModels, 'model-status');
  $('native-session').onchange = () => { $('resume').value = $('native-session').value; };
  $('create-form').onsubmit = protect(async event => {
    event.preventDefault();
    await launch('chat');
  }, 'create-error');
  $('login-agent').onclick = protect(() => launch('login'), 'create-error');
}
