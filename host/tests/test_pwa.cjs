// UI logic fixtures; no claims of browser installation, offline runtime or iPhone verification.
const assert = require('node:assert/strict');
const path = require('node:path');
const {pathToFileURL} = require('node:url');

class Events {
  constructor() { this.events = {}; }
  addEventListener(name, handler) { (this.events[name] ||= []).push(handler); }
  async fire(name, event = {}) { for (const handler of this.events[name] || []) await handler(event); }
}
class Element extends Events {
  constructor() { super(); this.attributes = {}; this.hidden = false; this.disabled = false; this.textContent = ''; this.classList = {toggle() {}}; }
  setAttribute(key, value) { this.attributes[key] = value; }
  focus() { this.focused = true; }
}
const IDS = ['pwa-connection', 'pwa-install', 'pwa-install-guide', 'pwa-instructions', 'pwa-close-guide', 'pwa-update', 'pwa-reload',
  'install-banner', 'install-banner-text', 'install-open', 'install-dismiss'];

function setGlobal(name, value) {
  Object.defineProperty(globalThis, name, {value, configurable: true, writable: true});
}

function fixture(startPwa, options = {}) {
  const nodes = Object.fromEntries(IDS.map(id => [id, new Element()]));
  // Markup defaults from index.html.
  nodes['pwa-install-guide'].hidden = true;
  nodes['pwa-update'].hidden = true;
  nodes['install-banner'].hidden = true;
  const window = new Events(), mode = new Events(), sw = new Events(), registration = new Events();
  let reloads = 0, registrations = 0;
  mode.matches = !!options.standalone;
  window.matchMedia = () => mode;
  window.isSecureContext = options.secure !== false;
  window.location = {reload() { reloads++; }};
  window.innerHeight = 800;
  registration.waiting = options.waiting || null;
  sw.controller = options.controller === false ? null : {};
  sw.register = async url => { assert.equal(url, '/sw.js'); registrations++; return registration; };
  const navigator = {onLine: true, userAgent: options.ios ? 'iPhone' : 'Test browser', serviceWorker: sw};
  const viewportValues = {};
  window.visualViewport = new Events();
  window.visualViewport.height = 720;
  window.visualViewport.offsetTop = 0;
  setGlobal('window', window);
  setGlobal('navigator', navigator);
  const root = {dataset: {}, style: {setProperty(k, v) { viewportValues[k] = v; }}};
  setGlobal('document', {getElementById: id => nodes[id], documentElement: root});
  setGlobal('requestAnimationFrame', fn => { fn(); return 1; });
  setGlobal('cancelAnimationFrame', () => {});
  startPwa();
  return {
    window, mode, sw, registration, navigator, viewportValues, root,
    connection: nodes['pwa-connection'], install: nodes['pwa-install'], guide: nodes['pwa-install-guide'],
    instructions: nodes['pwa-instructions'], closeGuide: nodes['pwa-close-guide'], update: nodes['pwa-update'], reload: nodes['pwa-reload'],
    banner: nodes['install-banner'], bannerText: nodes['install-banner-text'], bannerOpen: nodes['install-open'], dismiss: nodes['install-dismiss'],
    get reloads() { return reloads; }, get registrations() { return registrations; },
  };
}
const tick = () => new Promise(resolve => setImmediate(resolve));

(async () => {
  const {startPwa} = await import(pathToFileURL(path.join(__dirname, '../public/js/pwa.js')).href);
  const ios = fixture(startPwa, {ios: true});
  ios.window.visualViewport.height = 360;
  ios.window.visualViewport.offsetTop = 20;
  await ios.window.visualViewport.fire('resize');
  assert.equal(ios.viewportValues['--aterus-visible-height'], '360px');
  assert.equal(ios.viewportValues['--aterus-visible-top'], '20px');
  // A keyboard taking over 150px of the 800px window is marked, so the tab bar can step aside.
  assert.equal(ios.root.dataset.keyboard, 'open', 'a shrunken viewport marks the keyboard open');
  ios.window.visualViewport.height = 700;
  await ios.window.visualViewport.fire('resize');
  assert.equal(ios.root.dataset.keyboard, 'closed', 'a small change (browser bars) is not a keyboard');
  assert.equal(ios.banner.hidden, false, 'iPhone Safari is offered installation');
  await ios.bannerOpen.fire('click');
  assert.match(ios.bannerText.textContent, /Safari.*Add to Home Screen/, 'the banner explains how to install in place');
  await ios.install.fire('click');
  assert.equal(ios.guide.hidden, false);
  assert.match(ios.instructions.textContent, /Safari.*Add to Home Screen/);
  assert.equal(ios.install.attributes['aria-expanded'], 'true');
  await ios.closeGuide.fire('click');
  assert.equal(ios.guide.hidden, true);
  assert.equal(ios.install.focused, true);
  const installed = fixture(startPwa, {standalone: true});
  assert.equal(installed.install.hidden, true);
  assert.equal(installed.banner.hidden, true, 'no banner once installed');
  const insecure = fixture(startPwa, {secure: false});
  await insecure.install.fire('click');
  assert.match(insecure.instructions.textContent, /HTTPS/);
  assert.equal(insecure.registrations, 0);
  assert.equal(insecure.banner.hidden, true, 'no banner where installation is impossible');

  const browser = fixture(startPwa);
  assert.equal(browser.banner.hidden, true, 'no banner until the browser offers installation');
  let prevented = false, prompted = 0;
  const offer = () => ({preventDefault() { prevented = true; }, prompt: async () => { prompted++; }, userChoice: Promise.resolve({outcome: 'dismissed'})});
  await browser.window.fire('beforeinstallprompt', offer());
  assert.equal(prevented, true);
  assert.equal(browser.banner.hidden, false);
  await browser.bannerOpen.fire('click');
  assert.equal(prompted, 1, 'the banner uses the browser prompt');
  assert.equal(browser.banner.hidden, false, 'a declined prompt keeps the banner to explain');
  assert.match(browser.bannerText.textContent, /not installed.*Settings/i, 'a declined prompt says so');
  assert.equal(browser.bannerOpen.hidden, true, 'the used prompt cannot be offered again');

  await browser.install.fire('click');
  assert.equal(prompted, 1, 'a deferred install event can only be consumed once');
  assert.equal(browser.guide.hidden, false);

  browser.navigator.onLine = false;
  await browser.window.fire('offline');
  assert.equal(browser.connection.hidden, false);
  assert.match(browser.connection.textContent, /cannot be controlled/);
  browser.navigator.onLine = true;
  await browser.window.fire('online');
  assert.match(browser.connection.textContent, /retry the Mac connection/);

  // An accepted prompt closes the banner; a prompt that throws reads as declined.
  for (const [userChoice, hidden] of [[Promise.resolve({outcome: 'accepted'}), true], [Promise.reject(new Error('blocked')), false]]) {
    userChoice.catch(() => {});
    const other = fixture(startPwa);
    await other.window.fire('beforeinstallprompt', {preventDefault() {}, prompt: async () => {}, userChoice});
    await other.bannerOpen.fire('click');
    assert.equal(other.banner.hidden, hidden);
    if (!hidden) assert.match(other.bannerText.textContent, /not installed/i);
  }

  // Dismissal lasts for this page session, even if the browser offers again.
  const dismissed = fixture(startPwa);
  await dismissed.window.fire('beforeinstallprompt', offer());
  await dismissed.dismiss.fire('click');
  assert.equal(dismissed.banner.hidden, true);
  await dismissed.window.fire('beforeinstallprompt', offer());
  assert.equal(dismissed.banner.hidden, true, 'a dismissed banner stays dismissed');
  await dismissed.install.fire('click');
  assert.equal(prompted, 2, 'Settings can still install after the banner is dismissed');
  await dismissed.window.fire('appinstalled');
  assert.equal(dismissed.install.hidden, true);
  const messages = [];
  const upgrade = fixture(startPwa, {waiting: {postMessage: message => messages.push(message)}});
  await tick();
  assert.equal(upgrade.update.hidden, false);
  await upgrade.sw.fire('controllerchange');
  assert.equal(upgrade.reloads, 0, 'an unsolicited controller change must never interrupt input');
  await upgrade.reload.fire('click');
  assert.equal(messages.length, 1);
  assert.equal(messages[0].type, 'ATERUS_ACTIVATE_UPDATE');
  assert.equal(upgrade.reloads, 0, 'wait for the selected worker to activate before reloading');
  await upgrade.sw.fire('controllerchange');
  assert.equal(upgrade.reloads, 1);
  const firstInstall = fixture(startPwa, {waiting: {postMessage() {}}, controller: false});
  await tick();
  assert.equal(firstInstall.update.hidden, true, 'first install is not an update');
  console.log('PASS: PWA install guidance in Settings and a dismissible in-flow banner, deferred prompt single-use, standalone detection, offline/reconnect notice, intentional update reload (fixtures only)');
})().catch(error => { console.error(error); process.exitCode = 1; });
