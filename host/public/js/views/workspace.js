// Workspace view: sidebar agents, the session list and the overview counters.
import {api} from '../api.js';
import {forgetAttention, showAttention} from '../attention.js';
import {$, element, toast} from '../dom.js';
import {readinessMark, readinessText, store} from '../store.js';
import {renderSessionList, resetSessionList} from './session-list.js';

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

const plural = (count, one, many) => (count === 1 ? one : many);

// Phones waiting for the owner's approval, shown on the Devices link from any page.
function devicesBadge(count) {
  const badge = $('devices-badge');
  badge.hidden = !count;
  const number = element('span', '', String(count));
  number.setAttribute('aria-hidden', 'true');
  badge.replaceChildren(...(count ? [number, element('span', 'visually-hidden',
    ', ' + count + (count === 1 ? ' phone' : ' phones') + ' waiting for approval')] : []));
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

// The last state drawn; the 4-second refresh redraws nothing when it is unchanged.
let drawn = '';
// After sign-out nothing on screen is current, so the next sign-in draws everything.
export function forgetDrawn() {
  drawn = '';
  pickerDrawn = '';
  resetSessionList();
  forgetAttention();
}

// The agents last drawn in the New session picker, which waits while the sheet is open.
let pickerDrawn = '';

export async function refresh() {
  const state = await api('/api/state');
  store.state = state;
  $('auth').classList.add('hidden');
  $('shell').classList.remove('hidden');
  // Never rebuild the readiness radios while someone is choosing in the New session sheet.
  const agentsKey = JSON.stringify(state.agents);
  if (!$('create-dialog').open && agentsKey !== pickerDrawn) {
    pickerDrawn = agentsKey;
    renderAgentPicker(state.agents);
  }
  // A session that stops running is mentioned once, wherever the user is.
  for (const session of state.sessions) {
    if (store.lastStates[session.id] === 'running' && session.state !== 'running') toast(session.title + ' · ' + session.state);
    store.lastStates[session.id] = session.state;
  }
  showAttention(state.sessions);
  // Relative times change by the minute, so the list decides for itself whether to redraw.
  renderSessionList();
  const key = JSON.stringify(state);
  if (key === drawn) return;
  drawn = key;
  $('device-label').textContent = state.device;
  $('workspace-path').textContent = state.workspace;
  const live = state.sessions.filter(s => s.state === 'running' || s.state === 'viewing').length;
  const installed = state.agents.filter(agent => agent.installed).length;
  $('active-count').textContent = String(live);
  $('active-label').textContent = plural(live, 'live session', 'live sessions');
  $('agent-count').textContent = String(installed);
  $('agent-label').textContent = plural(installed, 'agent installed', 'agents installed');
  devicesBadge(state.owner ? state.pending_pairs || 0 : 0);
  $('agent-list').replaceChildren(...state.agents.map(agentRow));
  $('attach-existing').disabled = !state.owner;
}
