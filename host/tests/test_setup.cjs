// The "Finish setting up" card a paired phone sees on Sessions: the steps left, the alert offer
// at the moment it makes sense, the exact iOS steps when alerts are blocked, and the card
// leaving for good once it is done or hidden. Fixtures only: no browser, push service or agent.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHost, load, tick} = require('./fixtures/dom.cjs');

function setGlobal(name, value) {
  Object.defineProperty(globalThis, name, {value, configurable: true, writable: true});
}

const FIX = {id: 's1', agent: 'claude', title: 'Fix the build', state: 'running', created: 1767225600};
const saved = new Map();
let permission = 'default';
let answer = 'granted';
let standalone = false;

function reset({sessions = [], owner = false} = {}) {
  const host = createHost();
  host.route({
    'POST /api/push/subscribe': () => ({available: true, subscribed: true, show_text: false, quiet_start: null, quiet_end: null, key: 'a2V5'}),
    'GET /api/push': () => ({available: true, subscribed: false, key: 'a2V5'}),
  });
  return {host, state: {owner, device: 'iPhone', workspace: '/w', sessions, agents: []}};
}

(async () => {
  setGlobal('localStorage', {
    getItem: key => saved.get(key) ?? null,
    setItem: (key, value) => saved.set(key, String(value)),
    removeItem: key => saved.delete(key),
  });
  setGlobal('matchMedia', query => ({matches: query.includes('display-mode: standalone') ? standalone : false}));
  setGlobal('navigator', {userAgent: 'iPhone', serviceWorker: {ready: Promise.resolve({pushManager: {
    getSubscription: async () => null,
    subscribe: async () => ({endpoint: 'https://web.push.apple.com/x', options: {}, toJSON: () => ({endpoint: 'https://web.push.apple.com/x', keys: {p256dh: 'p', auth: 'a'}})}),
  }})}});
  setGlobal('isSecureContext', true);
  setGlobal('PushManager', class {});
  setGlobal('Notification', {
    get permission() { return permission; },
    requestPermission: async () => { permission = answer; return answer; },
  });
  setGlobal('atob', text => Buffer.from(text, 'base64').toString('binary'));

  const {store} = await load('store.js');
  const {bindSetup, renderSetup} = await load('views/setup.js');
  const {watchInstallOffer} = await load('pwa.js');
  const onPhone = agent => setGlobal('navigator', {...globalThis.navigator, userAgent: agent});
  const names = host => host.$('setup-steps').children.map(item => item.children.find(child => child.classList.contains('setup-step-name')).textContent);
  const stepButtons = (host, name) => {
    const step = host.$('setup-steps').children.find(item => item.children.some(child => child.textContent === name));
    return step.children.filter(child => child.tag === 'button');
  };

  // ---- Just paired: the card says what is left, in the order a phone does it.
  {
    const {host, state} = reset();
    bindSetup();
    renderSetup(state);
    assert.equal(host.$('setup-card').hidden, false);
    assert.deepEqual(names(host), ['Add Aterus to your Home Screen', 'Start a session'],
      'alerts are not offered before anything is running');
    // The Home Screen step explains itself in place, with the words Settings also uses.
    await stepButtons(host, 'Add Aterus to your Home Screen')[0].onclick();
    assert.match(host.$('setup-note').textContent, /Add to Home Screen/);
    // The words come with a picture of the control they name, drawn rather than fetched, and
    // put where this browser keeps it: Safari's Share button sits along the bottom.
    assert.equal(host.$('setup-picture').hidden, false);
    const drawn = host.$('setup-picture').children[0];
    assert.match(drawn.text, /Safari keeps Share at the bottom/);
    assert.ok(drawn.children[0].classList.contains('bottom'), 'the bar is drawn where Safari puts it');
    assert.equal(drawn.children[0].attributes['aria-hidden'], 'true',
      'the drawing is decoration; the caption and the steps carry every word of it');
    // Start a session opens the sheet it would open from the page heading.
    assert.equal(host.$('create-dialog').open, false);
  }

  // ---- The owner computer never sees it: it is the phone's first run, not the Mac's.
  {
    const {host, state} = reset({owner: true, sessions: [FIX]});
    renderSetup(state);
    assert.equal(host.$('setup-card').hidden, true);
  }

  // ---- A session is running: that is the moment an alert has something to say.
  {
    const {host, state} = reset({sessions: [FIX]});
    renderSetup(state);
    assert.deepEqual(names(host), ['Add Aterus to your Home Screen', 'Turn on alerts when a session needs you', 'Start a session']);
    const done = host.$('setup-steps').children.find(item => item.children.some(child => child.textContent === 'Start a session'));
    assert.equal(done.classList.contains('done'), true, 'the session step is ticked once one exists');
    assert.equal(stepButtons(host, 'Start a session').length, 0, 'a finished step offers nothing to tap');
    // Permission is asked here, after the tap, and only once.
    const [turnOn, notNow] = stepButtons(host, 'Turn on alerts when a session needs you');
    assert.equal(notNow.textContent, 'Not now');
    await turnOn.onclick();
    await tick();
    assert.equal(host.requests('POST /api/push/subscribe').length, 1);
    assert.match(host.$('setup-note').textContent, /^Alerts are on/);
    renderSetup(state);
    const alerts = host.$('setup-steps').children.find(item => item.children.some(child => child.textContent === 'Turn on alerts when a session needs you'));
    assert.equal(alerts.classList.contains('done'), true);
    assert.equal(stepButtons(host, 'Turn on alerts when a session needs you').length, 0);
  }

  // ---- Not now: offered once, then never again, and the rest of the card stays.
  {
    saved.delete('aterus.push');
    permission = 'default';
    const {host, state} = reset({sessions: [FIX]});
    renderSetup(state);
    const [, notNow] = stepButtons(host, 'Turn on alerts when a session needs you');
    await notNow.onclick();
    assert.deepEqual(names(host), ['Add Aterus to your Home Screen', 'Start a session']);
    assert.equal(host.$('setup-card').hidden, false);
    assert.equal(saved.get('aterus-tip-alerts-offer'), 'seen');
    renderSetup(state);
    assert.deepEqual(names(host), ['Add Aterus to your Home Screen', 'Start a session'], 'it does not come back');
    saved.delete('aterus-tip-alerts-offer');
  }

  // ---- Once the phone has a session the card folds: its own New session button was a second
  // one a few lines from the page's, and what is left to do is optional.
  {
    saved.delete('aterus-tip-alerts-offer');
    permission = 'default';
    const {host, state} = reset();
    bindSetup();
    renderSetup(state);
    assert.equal(host.$('setup-steps').hidden, false, 'open while the first run is still on');
    assert.equal(host.$('setup-toggle').hidden, true, 'and nothing to fold it with');

    const started = reset({sessions: [FIX]});
    bindSetup();
    renderSetup(started.state);
    assert.equal(started.host.$('setup-card').hidden, false, 'the card is still there');
    assert.equal(started.host.$('setup-steps').hidden, true, 'but the steps are folded away');
    assert.equal(started.host.$('setup-card').dataset.folded, 'true');
    const toggle = started.host.$('setup-toggle');
    assert.equal(toggle.hidden, false);
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.deepEqual(names(started.host), ['Add Aterus to your Home Screen', 'Turn on alerts when a session needs you', 'Start a session'],
                     'the steps are still there to be opened, not thrown away');

    // Asked for, it opens -- and a refresh does not shut it again under the reader's hands.
    toggle.onclick();
    assert.equal(started.host.$('setup-steps').hidden, false);
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(toggle.textContent, 'Hide');
    renderSetup(started.state);
    assert.equal(started.host.$('setup-steps').hidden, false, 'a redraw leaves an opened card open');
    toggle.onclick();
    assert.equal(started.host.$('setup-steps').hidden, true, 'and it folds again when asked');
    assert.match(started.host.$('setup-toggle').textContent, /^Show the /);
  }

  // ---- Blocked in iOS settings: the exact steps, not "check your settings".
  {
    permission = 'denied';
    const {host, state} = reset({sessions: [FIX]});
    renderSetup(state);
    const buttons = stepButtons(host, 'Turn on alerts when a session needs you');
    assert.deepEqual(buttons.map(button => button.textContent), ['How to allow them', 'Not now']);
    await buttons[0].onclick();
    const note = host.$('setup-note').textContent;
    for (const words of ['Settings', 'Notifications', 'Allow Notifications', 'Home Screen']) {
      assert.ok(note.includes(words), 'the iOS steps name ' + words);
    }
    assert.equal(host.requests('POST /api/push/subscribe').length, 0, 'a blocked device is never asked again');
    permission = 'default';
  }

  // ---- Everything done: the card goes, and it stays gone.
  {
    standalone = true;
    permission = 'granted';
    saved.set('aterus.push', 'on');
    const {host, state} = reset({sessions: [FIX]});
    renderSetup(state);
    assert.equal(host.$('setup-card').hidden, true);
    assert.equal(saved.get('aterus-tip-finish-setup'), 'seen');
    standalone = false;
    saved.delete('aterus.push');
    permission = 'default';
    renderSetup(state);
    assert.equal(host.$('setup-card').hidden, true, 'a finished first run does not start again');
    saved.delete('aterus-tip-finish-setup');
  }

  // ---- Hide this: gone on this device, and Settings still has every step.
  {
    const {host, state} = reset({sessions: [FIX]});
    bindSetup();
    renderSetup(state);
    host.$('setup-dismiss').onclick();
    assert.equal(host.$('setup-card').hidden, true);
    assert.equal(saved.get('aterus-tip-finish-setup'), 'seen');
    renderSetup(state);
    assert.equal(host.$('setup-card').hidden, true);
    saved.delete('aterus-tip-finish-setup');
  }

  // ---- An Android phone gets Android's words and Android's picture, not one paragraph
  // hedging about both phones.
  {
    onPhone('Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/120');
    const {host, state} = reset();
    bindSetup();
    renderSetup(state);
    await stepButtons(host, 'Add Aterus to your Home Screen')[0].onclick();
    assert.match(host.$('setup-note').textContent, /open your browser menu \u2014 the three dots at the top right \u2014 and tap Install app/);
    const drawn = host.$('setup-picture').children[0];
    assert.match(drawn.text, /menu at the top right/);
    assert.ok(drawn.children[0].classList.contains('top'), 'the bar is drawn where Android puts it');
  }

  // ---- Where the browser offers to install Aterus itself, the step takes that offer: one tap
  // instead of four. Safari never offers, so an iPhone keeps the written steps.
  {
    const browser = {listeners: {}, addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }};
    watchInstallOffer(browser);
    const {host, state} = reset();
    bindSetup();
    renderSetup(state);
    const button = () => stepButtons(host, 'Add Aterus to your Home Screen')[0];
    assert.equal(button().textContent, 'How', 'no offer yet, so the steps are the way in');
    let prompted = 0;
    let prevented = false;
    const offer = outcome => ({
      preventDefault() { prevented = true; },
      prompt: async () => { prompted++; },
      userChoice: Promise.resolve({outcome}),
    });
    browser.listeners.beforeinstallprompt[0](offer('accepted'));
    assert.equal(prevented, true, 'the browser is asked not to show its own bar over the page');
    assert.equal(button().textContent, 'Install',
      'the card takes the new button at once, without waiting for anything else to redraw it');
    await button().onclick();
    assert.equal(prompted, 1);
    assert.match(host.$('setup-note').textContent, /installing/);
    assert.equal(host.$('setup-picture').hidden, true, 'no picture of a menu nobody has to open');
    assert.equal(button().textContent, 'How', 'an offer is good once; the steps are what is left');

    // Declined: the steps and the picture, not a dead end.
    browser.listeners.beforeinstallprompt[0](offer('dismissed'));
    assert.equal(button().textContent, 'Install');
    await button().onclick();
    assert.equal(prompted, 2);
    assert.match(host.$('setup-note').textContent, /Install app/);
    assert.equal(host.$('setup-picture').hidden, false, 'and the picture comes back with them');
    // Installed elsewhere: the offer is spent, however it was used.
    browser.listeners.beforeinstallprompt[0](offer('accepted'));
    browser.listeners.appinstalled[0]();
    assert.equal(button().textContent, 'How');
    onPhone('iPhone');
  }

  // ---- The card is part of the page, above the session list, and announces its own changes.
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert.match(html, /<section id="setup-card" class="setup-card" aria-labelledby="setup-title" hidden>/);
  // The fold is a real button that says what it controls, not a tap on the heading.
  assert.match(html, /<button id="setup-toggle" type="button" class="link-button" aria-expanded="true" aria-controls="setup-steps" hidden><\/button>/);
  assert.match(html, /<p id="setup-note" class="setup-note" role="status"><\/p>/);
  assert.ok(html.indexOf('id="setup-card"') < html.indexOf('id="sessions"'), 'it comes before the session list');
  const sw = fs.readFileSync(path.join(__dirname, '../public/sw.js'), 'utf8');
  for (const file of ['/js/views/setup.js', '/js/install.js']) assert.ok(sw.includes("'" + file + "'"), 'the offline shell includes ' + file);

  // The store calls it on every refresh, so the card follows the sessions without its own poll.
  assert.ok(store.stateHooks.includes(renderSetup), 'the card redraws from the state the page already has');

  console.log('PASS: Finish setting up card (steps left, alerts offered once when something runs, exact iOS steps when blocked, dismissal kept per device; iPhone and Android each get their own words and their own drawn picture of the control to tap; the browser\'s own install offer becomes an Install button and is good once; fixtures only)');
})().catch(error => { console.error(error); process.exit(1); });
