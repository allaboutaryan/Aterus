// First-run guided setup for the owner: #/welcome and its steps #/welcome/folder, /agent,
// /phone and /done. One task per step, with a count, a Back button and a way out at every
// point. Help reopens it. Paired devices never see it. Sign-in status is not probed here: the
// guidance comes from agent-guide.js and the readiness the host already reported.
import {api} from '../api.js';
import {CREDENTIALS_NOTE, guideNodes, installGuide, installNodes, signInGuide} from '../agent-guide.js';
import {$, element, protect, setText} from '../dom.js';
import {onRoute, reflect, render, showView, WELCOME_STEPS} from '../router.js';
import {readinessText, store} from '../store.js';
import {openCreate} from './create.js';
import {movePhoneSetup, onPairing} from './devices.js';
import {showSession} from './terminal.js';
import {currentProject, projectPlace, projects} from './projects.js';
import {refresh} from './workspace.js';

// Addresses that mean "the start page": only these become the welcome on first run.
const HOME = ['', '#', '#/', '#/sessions'];
// The first step has no name of its own; the rest are addresses, so Back and a reload work.
const STEPS = ['intro', ...WELCOME_STEPS];
const TITLES = {
  intro: 'Your coding agents, within reach.',
  folder: 'Which project should agents work in?',
  agent: 'Pick a coding agent',
  phone: 'Connect your phone',
  done: 'You’re set up.',
};
const LEADS = {
  intro: 'Three things to know, then four short steps. You can reopen this from Help.',
  folder: 'Agents can only open files inside the folders you pick.',
  agent: 'Pick one to start with. The others stay here for whenever you want them.',
  phone: 'Optional. You can do this whenever you like.',
  done: 'Your agents are ready when you are.',
};
// Which buttons each step offers, and what the one that moves forward says.
const ACTIONS = {
  intro: {next: 'Get started'},
  folder: {back: true, next: 'Continue'},
  agent: {back: true, next: 'Continue'},
  phone: {back: true, skip: 'Skip for now'},
  done: {back: true, start: true},
};
const hashFor = step => (step === 'intro' ? '#/welcome' : '#/welcome/' + step);
// How often the open agent step looks for an agent that has just been installed.
const DETECT_MS = 2000;
// The three Aterus supports best: each one's CLI reports its own sign-in, so their cards can
// say something true. They stay on screen and the rest fold away, keeping the step one
// decision; an agent that is installed is always shown, wherever it comes in this list.
const PRIMARY = ['claude', 'codex', 'kiro'];
// What is ready to use comes before what would have to be installed first.
const ready = list => [...list.filter(agent => agent.installed), ...list.filter(agent => !agent.installed)];
let unfolded = false;
// Set when a phone is paired during this setup, so the last step can tick it off truthfully.
// Nothing else is claimed: a phone paired some other day is the Devices page's business.
let pairedHere = false;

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
  const front = agents.filter(agent => agent.installed || PRIMARY.includes(agent.id));
  const folded = agents.filter(agent => !front.includes(agent));
  const shown = JSON.stringify([unfolded, folded.length,
    agents.map(agent => [agent.id, agent.name, agent.installed, agent.readiness])]);
  if (shown === drawn) return;
  drawn = shown;
  const items = ready(unfolded ? agents : front).map(agentItem);
  if (folded.length) items.push(foldToggle(folded.length));
  $('welcome-agents').replaceChildren(...items);
}

// One row that reveals the agents held back, and folds them away again.
function foldToggle(count) {
  const item = element('li', 'guide-more');
  const button = element('button', 'link-button',
    unfolded ? 'Show fewer agents' : 'Show ' + count + ' more agent' + (count === 1 ? '' : 's'));
  button.type = 'button';
  button.setAttribute('aria-expanded', unfolded ? 'true' : 'false');
  button.onclick = () => {
    unfolded = !unfolded;
    drawAgents();
    // The row keeps its place at the end of the list, so keep the keyboard on it.
    const rows = $('welcome-agents').children;
    rows[rows.length - 1]?.children[0]?.focus();
  };
  item.append(button);
  return item;
}

// ---- The folder step. Names only: the paths live on the Workspaces page.

function renderProjects() {
  const current = currentProject();
  $('welcome-projects').replaceChildren(...projects().map(item => {
    const row = element('li', 'wizard-project');
    row.append(element('span', 'wizard-mark', item.missing ? '!' : '✓'));
    if (item.missing) row.append(element('span', 'visually-hidden', 'Missing: '));
    row.append(element('strong', 'wizard-project-name', item.name));
    const tags = [];
    if (item.default) tags.push('started here');
    if (current && current.id === item.id) tags.push('this device works here');
    if (tags.length) row.append(element('span', 'wizard-tag', tags.join(' · ')));
    return row;
  }));
  // Windows has no folder dialog Aterus can open: the path is typed.
  $('welcome-choose').hidden = /^win/.test(store.state?.platform || '');
}

async function applyFolders(message) {
  await refresh();
  renderProjects();
  setText($('welcome-folder-status'), message);
}

async function chooseFolder() {
  setText($('welcome-folder-error'), '');
  setText($('welcome-folder-status'), 'Choose a folder in the window that opened on this computer…');
  $('welcome-choose').disabled = true;
  try {
    const result = await api('/api/workspaces/choose', {});
    await applyFolders(result.cancelled ? 'No folder was added.' : result.workspace.name + ' added.');
  } catch (error) {
    setText($('welcome-folder-status'), '');
    throw error;
  } finally {
    $('welcome-choose').disabled = false;
  }
}

async function addTypedFolder(event) {
  event.preventDefault();
  setText($('welcome-folder-error'), '');
  const path = $('welcome-folder-input').value.trim();
  if (!path) {
    setText($('welcome-folder-error'), 'Type the full path of a folder on this computer.');
    return;
  }
  const result = await api('/api/workspaces/add', {path});
  $('welcome-folder-input').value = '';
  await applyFolders(result.workspace.name + ' added.');
}

// ---- The last step: what is ready, and what is not. A tick is only for what is really done.

function renderSummary() {
  const current = currentProject();
  const installed = (store.state?.agents || []).filter(agent => agent.installed);
  const rows = [
    [!!current, 'Project', current ? current.name : 'No folder chosen yet'],
    [installed.length > 0, 'Agents on this computer',
      installed.length ? installed.map(agent => agent.name).join(', ') : 'None installed yet'],
    [pairedHere, 'Your phone', pairedHere ? 'Paired. Open Aterus on it whenever you like.' : 'Pair one whenever you like, from Devices'],
  ];
  $('welcome-summary').replaceChildren(...rows.map(([done, label, value]) => {
    const row = element('li', 'wizard-summary-row' + (done ? ' done' : ''));
    const mark = element('span', 'wizard-mark', done ? '✓' : '–');
    mark.setAttribute('aria-hidden', 'true');
    row.append(mark, element('span', 'visually-hidden', done ? 'Done: ' : 'Not done: '),
      element('strong', '', label), element('span', 'wizard-summary-value', value));
    return row;
  }));
}

// ---- Showing a step.

function stepNow() {
  return $('welcome-wizard').dataset.step || 'intro';
}

function showStep(step) {
  const actions = ACTIONS[step];
  $('welcome-wizard').dataset.step = step;
  setText($('welcome-count'), 'Step ' + (STEPS.indexOf(step) + 1) + ' of ' + STEPS.length);
  setText($('welcome-title'), TITLES[step]);
  setText($('welcome-lead'), LEADS[step]);
  for (const name of STEPS) $('welcome-' + name).hidden = name !== step;
  // Pairing is not described on the phone step, it happens there: the one pairing panel moves
  // into the step while it is open, and back to the Devices page the moment it is not.
  if (step === 'phone') movePhoneSetup($('welcome-phone-host'), 'welcome-page');
  else movePhoneSetup($('devices-phone-home'), 'devices-page');
  $('welcome-back').hidden = !actions.back;
  $('welcome-next').hidden = !actions.next;
  if (actions.next) setText($('welcome-next'), actions.next);
  $('welcome-start').hidden = !actions.start;
  $('welcome-skip-step').hidden = !actions.skip;
  if (actions.skip) setText($('welcome-skip-step'), actions.skip);
  // Nothing is left to skip on the last step, and the way on is the primary button.
  $('welcome-skip').hidden = step === 'done';
}

function showWelcome(params = {}) {
  if (!store.state?.owner) {
    // Owner only: a paired device goes to Sessions and is told nothing about setup.
    $('welcome-agents').replaceChildren();
    reflect('#/sessions', {replace: true});
    showView('sessions');
    return;
  }
  // parse() admits only the four named steps, so the only other value is the first step's
  // plain address, which carries no step at all.
  const step = params.step || 'intro';
  setText($('welcome-error'), '');
  setText($('welcome-next-error'), '');
  setText($('welcome-folder-error'), '');
  $('welcome-credentials').textContent = CREDENTIALS_NOTE;
  showStep(step);
  if (step === 'folder') renderProjects();
  if (step === 'agent') {
    drawn = '';
    drawAgents();
  }
  if (step === 'done') renderSummary();
}

// Each step is its own address, so Back, a reload and the browser's own Back all work.
function goStep(step) {
  reflect(hashFor(step));
  render(true);
}

const move = by => () => goStep(STEPS[Math.min(STEPS.length - 1, Math.max(0, STEPS.indexOf(stepNow()) + by))]);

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

// Finishing or skipping is saved once for this install, then setup is out of the way.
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
  $('welcome-back').onclick = move(-1);
  $('welcome-next').onclick = move(1);
  $('welcome-skip-step').onclick = move(1);
  $('welcome-choose').onclick = protect(chooseFolder, 'welcome-folder-error');
  $('welcome-folder-form').onsubmit = protect(addTypedFolder, 'welcome-folder-error');
  $('welcome-skip').onclick = protect(() => finish('#/sessions'), 'welcome-next-error');
  // A paired phone is all this step was for, so it carries setup on rather than asking for a
  // press that has nothing left to decide. Only this step moves; elsewhere the panel is its own.
  onPairing(state => {
    if (state !== 'paired') return;
    pairedHere = true;
    if (!$('welcome-page').hidden && stepNow() === 'phone') goStep('done');
  });
  $('welcome-start').onclick = protect(async () => {
    await finish('#/sessions');
    // Open the sheet as New session would, so closing it returns focus to that button.
    $('new-session').focus();
    await protect(openCreate, 'create-error')();
  }, 'welcome-next-error');
  // While the agent step is open, Aterus looks for a newly installed agent every 2 s, so
  // someone who runs the install command in a terminal watches the card change by itself and
  // is never asked to refresh anything.
  setInterval(async () => {
    if (!store.state?.owner || $('welcome-page').hidden || stepNow() !== 'agent') return;
    if (globalThis.document?.hidden) return;
    try {
      await refresh();
    } catch (_) {
      // The host could not be reached; the connection banner already says so.
    }
    drawAgents();
  }, DETECT_MS);
}
