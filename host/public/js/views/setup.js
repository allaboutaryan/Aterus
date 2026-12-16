// The "Finish setting up" card: what a paired phone still has to do, once. It lists only steps
// that are real on this device, ticks them as they are done, and leaves for good when they all
// are or when the user hides it. Nothing here floats over the page or polls on its own.
import {$, element, protect, setText} from '../dom.js';
import {homeScreenApp, installPlatform, installSteps} from '../install.js';
import {installPicture} from '../install-picture.js';
import {installOffered, onInstallOffer, useInstallOffer} from '../pwa.js';
import {markTipSeen, tipSeen} from '../preferences.js';
import {store} from '../store.js';
import {openCreate} from './create.js';
import {blockedAdvice, pushBlocked, pushOn, turnOnPush} from './push.js';

const CARD = 'finish-setup';
const OFFER = 'alerts-offer';

// Folded shut by the page itself, until the reader asks for it. Their own tap wins for as long
// as the card is on screen; a redraw never shuts a card they opened.
let opened = false;

// The state the card was last drawn from, so a step that changes something redraws the card
// without waiting for the next refresh.
let shown = null;
const redraw = () => renderSetup(shown);

function note(text) {
  setText($('setup-note'), text);
  $('setup-picture').replaceChildren();
  $('setup-picture').hidden = true;
}

// The words, and beside them a picture of the control they name. Asking for the steps is the
// one moment the picture helps, so it appears then and goes when anything else is said.
function showHow() {
  note(installSteps());
  const picture = installPicture(installPlatform());
  if (!picture) return;
  $('setup-picture').append(picture);
  $('setup-picture').hidden = false;
}

// The steps, in the order a phone does them. The alert step appears only once a session is
// running: before that an alert has nothing to announce, and a browser asked too early is one
// that says no for good. Once offered and declined, it is not offered again on this device.
function steps(state) {
  const sessions = state.sessions || [];
  // Where the browser has offered to install Aterus itself -- Chrome and Edge on Android do,
  // Safari never has -- the button takes that offer, because one tap beats four. The written
  // steps are what is left when the offer was used, declined, or never made.
  const offered = installOffered();
  const list = [{
    id: 'home-screen', name: 'Add Aterus to your Home Screen', done: homeScreenApp(),
    label: offered ? 'Install' : 'How',
    run: offered ? async () => {
      const installing = await useInstallOffer();
      if (installing) note('Aterus is installing. Open its icon when it appears on your Home Screen.');
      else showHow();
      redraw();
    } : showHow,
  }];
  if (pushOn() || (sessions.some(session => session.state === 'running') && !tipSeen(OFFER))) {
    list.push({
      id: 'alerts', name: 'Turn on alerts when a session needs you', done: pushOn(),
      label: pushBlocked() ? 'How to allow them' : 'Turn on alerts', offer: true,
      run: async () => {
        if (pushBlocked()) return note(blockedAdvice());
        const problem = await turnOnPush();
        note(problem || 'Alerts are on. This device gets one when a session needs you.');
        redraw();
      },
    });
  }
  list.push({
    id: 'session', name: 'Start a session', done: sessions.length > 0,
    label: 'New session', run: openCreate,
  });
  return list;
}

function action(label, run) {
  const button = element('button', 'secondary setup-action', label);
  button.type = 'button';
  button.onclick = protect(run, 'setup-note');
  return button;
}

function stepItem(step) {
  const item = element('li', 'setup-step' + (step.done ? ' done' : ''));
  const mark = element('span', 'setup-mark', step.done ? '✓' : '○');
  mark.setAttribute('aria-hidden', 'true');
  item.append(mark);
  if (step.done) item.append(element('span', 'visually-hidden', 'Done: '));
  item.append(element('span', 'setup-step-name', step.name));
  if (step.done) return item;
  item.append(action(step.label, step.run));
  // An offer is made once: "Not now" takes the step away and keeps the rest of the card.
  if (step.offer) {
    item.append(action('Not now', () => {
      markTipSeen(OFFER);
      redraw();
    }));
  }
  return item;
}

// Draw the card from the state the page already has. Hidden on the computer that runs Aterus:
// this is the phone's first run, and Settings holds the same steps for good.
export function renderSetup(state) {
  const card = $('setup-card');
  shown = state;
  if (!state || state.owner || tipSeen(CARD)) {
    card.hidden = true;
    return;
  }
  const left = steps(state);
  if (left.every(step => step.done)) {
    // Finished: remembered, so a deleted session or a reinstalled browser does not start it again.
    markTipSeen(CARD);
    card.hidden = true;
    return;
  }
  card.hidden = false;
  $('setup-steps').replaceChildren(...left.map(stepItem));
  // The phone has a session: the first run is behind it and what is left -- adding Aterus to
  // the Home Screen, alerts -- is optional. Shown open, the step called "Start a session"
  // carries a New session button of its own, a second one a few lines from the page's. So the
  // list folds away and leaves a single line saying what is still there, until it is asked for.
  const settled = left.some(step => step.id === 'session' && step.done);
  const show = !settled || opened;
  const rest = left.filter(step => !step.done).length;
  const toggle = $('setup-toggle');
  toggle.hidden = !settled;
  toggle.textContent = show ? 'Hide' : (rest === 1 ? 'Show the step left' : 'Show the ' + rest + ' steps left');
  toggle.setAttribute('aria-expanded', String(show));
  $('setup-steps').hidden = !show;
  card.dataset.folded = String(!show);
}

export function bindSetup() {
  $('setup-toggle').onclick = () => {
    opened = !opened;
    redraw();
    if (opened) $('setup-steps').querySelector('button')?.focus();
  };
  // The browser makes its install offer when it likes, often after the card is already on
  // screen. The card takes the new button then, rather than waiting for the next thing to
  // happen to redraw it.
  onInstallOffer(redraw);
  $('setup-dismiss').onclick = () => {
    markTipSeen(CARD);
    note('');
    $('setup-card').hidden = true;
  };
  store.stateHooks.push(renderSetup);
}
