// New-session dialog: agent readiness, native session discovery, models and launch.
import {api} from '../api.js';
import {$, option, protect} from '../dom.js';
import {agentById, readinessText, store} from '../store.js';
import {openTerminal} from './terminal.js';
import {refresh} from './workspace.js';

const newSessionOption = () => option('Start a new session', '');

async function configureAgentControls() {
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
      $('agent-health').textContent += ' · ' + (controls.notice || 'OpenCode native sessions and provider/model IDs supported');
    }
  } catch (error) {
    if ($('agent-select').value === agent) $('agent-health').textContent = error.message;
  }
}

function agentHealth() {
  const agent = agentById($('agent-select').value);
  $('agent-health').textContent = agent ? [agent.version || agent.executable, readinessText(agent)].join(' · ') : '';
  $('native-session').replaceChildren(newSessionOption());
  $('resume').value = '';
  $('native-status').textContent = 'Refresh to discover native sessions in this workspace.';
  $('available-models').replaceChildren();
  $('model-status').textContent = '';
  configureAgentControls();
}

function openCreate() {
  $('cwd').value = store.state.workspace;
  $('create-error').textContent = '';
  agentHealth();
  $('create-dialog').showModal();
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
    $('native-session').replaceChildren(newSessionOption(), ...result.sessions.map(s => option(s.title || s.id, s.id)));
    $('native-status').textContent = result.error
      || (result.sessions.length + ' native sessions found. Resuming creates a new managed terminal; it does not attach an external terminal.');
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
    const session = await api('/api/sessions', {
      agent: $('agent-select').value, cwd: $('cwd').value, title: $('session-title').value,
      model: $('model').value, resume: $('resume').value, kind,
    });
    $('create-dialog').close();
    await refresh();
    await openTerminal(session);
  } finally {
    $('launch-button').disabled = false;
    configureAgentControls();
  }
}

export function bindCreate() {
  $('new-session').onclick = openCreate;
  $('empty-new').onclick = openCreate;
  $('close-create').onclick = () => $('create-dialog').close();
  $('agent-select').onchange = () => {
    $('model').value = '';
    agentHealth();
  };
  $('cwd').onchange = agentHealth;
  $('discover-sessions').onclick = protect(discoverSessions, 'native-status');
  $('discover-models').onclick = protect(discoverModels, 'model-status');
  $('native-session').onchange = () => { $('resume').value = $('native-session').value; };
  $('create-form').onsubmit = protect(async event => {
    event.preventDefault();
    await launch('chat');
  }, 'create-error');
  $('login-agent').onclick = protect(() => launch('login'), 'create-error');
}
