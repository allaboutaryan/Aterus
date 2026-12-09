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

// A session's folder as the user chose it: relative to the workspace, or the full path if outside.
function workspaceFolder(cwd) {
  const root = (store.state.workspace || '').replace(/\/+$/, '');
  if (!root || cwd === undefined) return cwd || '';
  const folder = cwd.replace(/\/+$/, '');
  if (folder === root) return 'Workspace root';
  return folder.startsWith(root + '/') ? folder.slice(root.length + 1) : cwd;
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

function sessionCard(session) {
  if (store.lastStates[session.id] === 'running' && session.state !== 'running') toast(session.title + ' · ' + session.state);
  store.lastStates[session.id] = session.state;
  const agent = agentById(session.agent);
  const card = element('button', 'session-card');
  card.id = 'card-' + session.id;
  const chip = statusChip(session.state);
  const top = element('span', 'card-top');
  const identity = element('span', 'card-agent');
  const avatar = element('span', 'agent-avatar', agent.name[0]);
  avatar.setAttribute('aria-hidden', 'true');
  identity.append(avatar, element('span', '', agent.name));
  top.append(identity, chip);
  const footer = element('span', 'card-footer');
  const created = new Date(session.created * 1000).toLocaleDateString(undefined, {month: 'short', day: 'numeric'});
  const action = element('span');
  const arrow = element('span', '', ' ↗');
  arrow.setAttribute('aria-hidden', 'true');
  action.append(element('span', '', 'Open terminal'), arrow);
  footer.append(element('span', '', created), action);
  card.append(top, element('span', 'card-title', session.title), element('span', 'card-path', workspaceFolder(session.cwd)), footer);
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

// The last state drawn; the 4-second refresh redraws nothing when it is unchanged.
let drawn = '';
// After sign-out nothing on screen is current, so the next sign-in draws everything.
export function forgetDrawn() {
  drawn = '';
  pickerDrawn = '';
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
  $('session-count').textContent = state.sessions.length;
  $('agent-list').replaceChildren(...state.agents.map(agentRow));
  const focused = globalThis.document?.activeElement?.id || '';
  $('sessions').replaceChildren(...state.sessions.map(sessionCard));
  if (focused.startsWith('card-')) [...$('sessions').children].find(card => card.id === focused)?.focus();
  $('empty').classList.toggle('hidden', state.sessions.length > 0);
  $('attach-existing').disabled = !state.owner;
}
