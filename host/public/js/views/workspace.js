// Workspace view: sidebar agents, the session list and the overview counters.
import {api} from '../api.js';
import {forgetAttention, showAttention} from '../attention.js';
import {$, element, toast} from '../dom.js';
import {readinessMark, readinessText, store} from '../store.js';
import {renderSessionList, resetSessionList} from './session-list.js';

// Aterus is tested with OpenCode 1.x. A newer major version may still work, so it gets a
// neutral note, never an error.
export function untestedVersion(agent) {
  if (agent.id !== 'opencode' || !agent.installed) return false;
  const major = Number.parseInt(String(agent.version || ''), 10);
  return Number.isFinite(major) && major > 1;
}

function untestedChip() {
  const chip = element('span', 'chip neutral', 'Untested version');
  chip.title = 'Aterus is tested with OpenCode 1. This version may still work.';
  return chip;
}

function agentRow(agent) {
  const row = element('div', 'agent-item' + (agent.installed ? '' : ' offline'));
  const info = element('span', 'agent-info');
  info.append(element('span', '', agent.name), element('small', '', agent.installed ? readinessText(agent) : 'Not installed'));
  if (untestedVersion(agent)) info.append(untestedChip());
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
  if (untestedVersion(agent)) card.append(untestedChip());
  return card;
}

// Choose an agent from outside the cards (a project opening where it was last used): the hidden
// select and the cards stay in step. An agent that is not installed is never chosen.
export function selectAgent(id) {
  const agents = store.state?.agents || [];
  if (!agents.some(agent => agent.id === id && agent.installed)) return false;
  $('agent-select').value = id;
  renderAgentPicker(agents);
  return true;
}

function renderAgentPicker(agents) {
  const picker = $('agent-select');
  const previous = picker.value;
  if (agents.some(agent => agent.id === previous && agent.installed)) picker.value = previous;
  else picker.value = agents.find(agent => agent.installed)?.id || '';
  // Agents you can start come first. The rest fold into one row, so Start is not two screens of
  // scrolling away on a phone; the cards inside stay disabled and still say how to install them.
  const ready = agents.filter(agent => agent.installed);
  const rest = agents.filter(agent => !agent.installed);
  const nodes = ready.map(agent => agentCard(agent, picker.value));
  if (rest.length) {
    const more = element('details', 'agent-more');
    const inside = element('div', 'agent-cards');
    inside.append(...rest.map(agent => agentCard(agent, picker.value)));
    more.append(element('summary', '', rest.length + ' more you can install'), inside);
    nodes.push(more);
  }
  $('agent-cards').replaceChildren(...nodes);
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

export async function refresh(signal) {
  const state = await api('/api/state', undefined, {signal});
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
  for (const hook of store.stateHooks) hook(state);
  // Relative times change by the minute, so the list decides for itself whether to redraw.
  renderSessionList();
  const key = JSON.stringify(state);
  if (key === drawn) return;
  drawn = key;
  $('device-label').textContent = state.device;
  const live = state.sessions.filter(s => s.state === 'running' || s.state === 'viewing').length;
  const installed = state.agents.filter(agent => agent.installed).length;
  $('active-count').textContent = String(live);
  $('active-label').textContent = plural(live, 'live session', 'live sessions');
  $('agent-count').textContent = String(installed);
  $('agent-label').textContent = plural(installed, 'agent installed', 'agents installed');
  devicesBadge(state.owner ? state.pending_pairs || 0 : 0);
  // Installed agents only; the rest are one link away in Help, where each has its install steps.
  const missing = state.agents.length - installed;
  const more = [];
  if (missing) {
    const link = element('a', 'agent-more', plural(missing, '1 more agent', missing + ' more agents') + ' you can install →');
    link.setAttribute('href', '#/help');
    more.push(link);
  }
  $('agent-list').replaceChildren(...state.agents.filter(agent => agent.installed).map(agentRow), ...more);
  $('attach-existing').disabled = !state.owner;
}
