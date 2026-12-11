// First-run welcome for the owner (#/welcome): where agents run, the workspace folder, and
// how to sign in to each agent. Skip is always there; Help reopens it. Paired devices never
// see it. Sign-in status is not probed here: the guidance comes from agent-guide.js.
import {api} from '../api.js';
import {CREDENTIALS_NOTE, guideNodes, installGuide, installNodes, signInGuide} from '../agent-guide.js';
import {$, element, protect} from '../dom.js';
import {onRoute, reflect, render, showView} from '../router.js';
import {readinessText, store} from '../store.js';
import {openCreate} from './create.js';
import {showSession} from './terminal.js';
import {projectPlace} from './projects.js';
import {refresh} from './workspace.js';

// Addresses that mean "the start page": only these become the welcome on first run.
const HOME = ['', '#', '#/', '#/sessions'];

// Before the first route renders: an owner who has not finished or skipped the welcome
// lands on it. A deep link (a session, Devices) is respected. Errors never block startup.
export async function firstRun() {
  if (!store.state?.owner || !HOME.includes(location.hash)) return;
  try {
    const {done} = await api('/api/onboarding');
    if (!done) reflect('#/welcome', {replace: true});
  } catch (_) {
    // The flag could not be read: open Aterus as usual.
  }
}

// Sign in runs the agent's own sign-in in a terminal, in the workspace root.
async function signIn(agent, guide, button) {
  $('welcome-error').textContent = '';
  button.disabled = true;
  try {
    const session = await api('/api/sessions', {
      agent: agent.id, ...projectPlace(), title: agent.name + ' sign-in', kind: guide.kind,
    });
    await refresh();
    await showSession(session);
  } finally {
    button.disabled = false;
  }
}

function agentItem(agent) {
  const item = element('li', 'guide-item');
  item.append(element('strong', 'guide-name', agent.name), element('span', 'guide-status', readinessText(agent)));
  if (!agent.installed) {
    const install = element('p', 'guide-text');
    install.append(...installNodes(installGuide(agent.id, agent.name)));
    item.append(install);
    return item;
  }
  const guide = signInGuide(agent.id, agent.name);
  const text = element('p', 'guide-text');
  text.append(...guideNodes(guide));
  const button = element('button', 'secondary', 'Sign in');
  button.type = 'button';
  button.setAttribute('aria-label', 'Sign in to ' + agent.name);
  button.onclick = protect(() => signIn(agent, guide, button), 'welcome-error');
  item.append(text, button);
  return item;
}

// Redraw the agent list only when what it shows changed, so polling never drops focus.
let drawn = '';
function drawAgents() {
  const agents = store.state.agents;
  const shown = JSON.stringify(agents.map(agent => [agent.id, agent.name, agent.installed, agent.readiness]));
  if (shown === drawn) return;
  drawn = shown;
  $('welcome-agents').replaceChildren(...agents.map(agentItem));
}

function showWelcome() {
  if (!store.state?.owner) {
    // Owner only: a paired device goes to Sessions and is told nothing about setup.
    $('welcome-agents').replaceChildren();
    reflect('#/sessions', {replace: true});
    showView('sessions');
    return;
  }
  $('welcome-error').textContent = '';
  $('welcome-next-error').textContent = '';
  $('welcome-workspace').textContent = store.state.workspace;
  $('welcome-credentials').textContent = CREDENTIALS_NOTE;
  drawn = '';
  drawAgents();
}

function showHelp() {
  $('help-welcome').hidden = !store.state?.owner;
  $('help-credentials').textContent = CREDENTIALS_NOTE;
  $('help-agents').replaceChildren(...(store.state?.agents || []).map(agent => {
    const item = element('li');
    item.append(element('strong', '', agent.name + ': '), ...(agent.installed
      ? guideNodes(signInGuide(agent.id, agent.name)) : installNodes(installGuide(agent.id, agent.name))));
    return item;
  }));
}

// Finishing or skipping is saved once for this install, then the welcome is out of the way.
// The next page renders at once (focus on its heading), before anything opens on top of it.
async function finish(next) {
  $('welcome-next-error').textContent = '';
  await api('/api/onboarding', {done: true});
  reflect(next);
  render(true);
}

export function bindWelcome() {
  onRoute('welcome', showWelcome);
  onRoute('help', showHelp);
  $('welcome-skip').onclick = protect(() => finish('#/sessions'), 'welcome-next-error');
  $('welcome-pair').onclick = protect(() => finish('#/devices'), 'welcome-next-error');
  $('welcome-start').onclick = protect(async () => {
    await finish('#/sessions');
    // Open the sheet as New session would, so closing it returns focus to that button.
    $('new-session').focus();
    await protect(openCreate, 'create-error')();
  }, 'welcome-next-error');
  // Agent status is refreshed in the background; keep an open welcome page current.
  setInterval(() => {
    if (store.state?.owner && !$('welcome-page').hidden) drawAgents();
  }, 4000);
}
