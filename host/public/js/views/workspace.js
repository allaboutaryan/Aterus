// Workspace view: sidebar agents, session cards and the overview counters.
import {api} from '../api.js';
import {$, element, protect, toast} from '../dom.js';
import {statusChip} from '../status.js';
import {agentById, readinessMark, readinessText, store} from '../store.js';
import {showSession} from './terminal.js';

function agentRow(agent) {
  const row = element('div', 'agent-item' + (agent.installed ? '' : ' offline'));
  const info = element('span', 'agent-info');
  info.append(element('span', '', agent.name), element('small', '', agent.installed ? readinessText(agent) : 'Not installed'));
  row.append(element('span', 'agent-avatar', agent.name[0]), info, element('span', 'dot'));
  row.title = agent.installed
    ? [agent.version || agent.executable, readinessText(agent)].join(' · ')
    : agent.executable + ' is not installed';
  return row;
}

function sessionCard(session) {
  if (store.lastStates[session.id] === 'running' && session.state !== 'running') toast(session.title + ' · ' + session.state);
  store.lastStates[session.id] = session.state;
  const agent = agentById(session.agent);
  const card = element('button', 'session-card');
  const top = element('div', 'card-top');
  const identity = element('div', 'card-agent');
  identity.append(element('span', 'agent-avatar', agent.name[0]), element('span', '', agent.name));
  top.append(identity, statusChip(session.state));
  const footer = element('div', 'card-footer');
  const created = new Date(session.created * 1000).toLocaleDateString(undefined, {month: 'short', day: 'numeric'});
  footer.append(element('span', '', created), element('span', '', 'Open terminal ↗'));
  card.append(top, element('h3', '', session.title), element('span', 'card-path', session.cwd), footer);
  card.onclick = protect(() => showSession(session));
  return card;
}

// New session readiness cards: one radio per agent. The hidden #agent-select holds the choice.
function agentCard(agent, selected) {
  const radio = element('input');
  radio.type = 'radio';
  radio.name = 'agent';
  radio.value = agent.id;
  radio.disabled = !agent.installed;
  radio.checked = agent.id === selected;
  radio.onchange = () => {
    if (!radio.checked) return;
    $('agent-select').value = agent.id;
    $('agent-select').onchange?.();
  };
  const [icon, tone] = readinessMark(agent);
  const mark = element('span', 'status-icon', icon);
  mark.setAttribute('aria-hidden', 'true');
  const readiness = element('span', 'status ' + tone);
  readiness.append(mark, element('span', 'status-label', readinessText(agent)));
  const card = element('label', 'agent-card');
  card.append(radio, element('span', 'agent-card-name', agent.name),
    element('span', 'agent-card-meta', agent.installed ? (agent.version || agent.executable || '') : agent.executable || ''), readiness);
  return card;
}

function renderAgentPicker(agents) {
  const picker = $('agent-select');
  const previous = picker.value;
  if (agents.some(agent => agent.id === previous && agent.installed)) picker.value = previous;
  else picker.value = agents.find(agent => agent.installed)?.id || '';
  $('agent-cards').replaceChildren(...agents.map(agent => agentCard(agent, picker.value)));
  $('new-session').disabled = !picker.value;
  $('empty-new').disabled = !picker.value;
}

export async function refresh() {
  const state = await api('/api/state');
  store.state = state;
  $('auth').classList.add('hidden');
  $('shell').classList.remove('hidden');
  $('device-label').textContent = state.device;
  $('workspace-path').textContent = state.workspace;
  $('active-count').textContent = state.sessions.filter(s => s.state === 'running' || s.state === 'viewing').length;
  $('agent-count').textContent = state.agents.filter(agent => agent.installed).length;
  $('session-count').textContent = state.sessions.length;
  $('agent-list').replaceChildren(...state.agents.map(agentRow));
  renderAgentPicker(state.agents);
  $('sessions').replaceChildren(...state.sessions.map(sessionCard));
  $('empty').classList.toggle('hidden', state.sessions.length > 0);
  $('attach-existing').disabled = !state.owner;
}
