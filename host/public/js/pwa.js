// Installable app support: visible-viewport tracking for phone keyboards, install
// guidance (Settings, plus a dismissible in-flow banner) and an update notice that
// never reloads unasked. Nothing here floats over content. Offline and reconnecting
// notices live in connection.js.
import {appleMobile, homeScreenApp, installSteps} from './install.js';

// The browser's own install offer. It lives at the top of this module because two screens use
// it: the button and banner below, and the phone's Finish setting up card. An offer can be
// taken up once; afterwards, and in browsers that never make one, the written steps are the
// way in. Nothing here asks for the offer -- the browser decides whether to make it.
let installPrompt = null;
const offerWatchers = [];

export function installOffered() {
  return installPrompt !== null;
}

// Told when an offer arrives or is used up, so a card already on screen can change its button
// instead of waiting for the next thing that happens to redraw it.
export function onInstallOffer(watcher) {
  offerWatchers.push(watcher);
}

function setOffer(offer) {
  installPrompt = offer;
  for (const watcher of offerWatchers) watcher(installPrompt !== null);
}

// Starts listening for the browser's offer. Given the window rather than reaching for it, so
// the screens that show an offer and the tests that drive one are looking at the same one.
export function watchInstallOffer(view) {
  view.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    setOffer(event);
  });
  view.addEventListener('appinstalled', () => setOffer(null));
}

// Takes up the offer and says whether the person accepted. A browser that throws here has
// decided for them: that is a no, and the caller shows the written steps instead.
export async function useInstallOffer() {
  if (!installPrompt) return false;
  const offer = installPrompt;
  setOffer(null);
  try {
    await offer.prompt();
    return (await offer.userChoice).outcome === 'accepted';
  } catch (_) {
    return false;
  }
}

// iOS keyboards shrink the visual viewport before layout viewport units.
// Keep the terminal controls inside the visible area, without forcing focus.
function trackViewport() {
  let frame = 0;
  const update = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const viewport = window.visualViewport;
      const root = document.documentElement;
      const height = viewport?.height || window.innerHeight;
      root.style.setProperty('--aterus-visible-height', `${height}px`);
      root.style.setProperty('--aterus-visible-top', `${viewport?.offsetTop || 0}px`);
      // An on-screen keyboard takes far more than browser bars do; CSS hides the tab bar then.
      root.dataset.keyboard = window.innerHeight - height > 150 ? 'open' : 'closed';
    });
  };
  window.visualViewport?.addEventListener('resize', update);
  window.visualViewport?.addEventListener('scroll', update);
  window.addEventListener('orientationchange', update);
  update();
}

export function startPwa() {
  trackViewport();
  const byId = id => document.getElementById(id);
  const install = byId('pwa-install');
  const guidance = byId('pwa-install-guide');
  const instructions = byId('pwa-instructions');
  const closeGuide = byId('pwa-close-guide');
  const update = byId('pwa-update');
  const reload = byId('pwa-reload');
  const banner = byId('install-banner');
  const bannerText = byId('install-banner-text');
  const bannerOpen = byId('install-open');
  const dismiss = byId('install-dismiss');

  let registration = null;
  let reloadRequested = false;
  // Dismissal lasts for this page session only; nothing is stored.
  let bannerDismissed = false;
  const displayMode = window.matchMedia('(display-mode: standalone)');
  // The same checks and the same words the Finish setting up card uses.
  const isStandalone = homeScreenApp;
  const isAppleMobile = appleMobile;
  const guideText = installSteps;

  function showGuide() {
    instructions.textContent = guideText();
    guidance.hidden = false;
    install.setAttribute('aria-expanded', 'true');
  }

  // Offer the banner only where installing is possible and not done yet.
  function bannerState() {
    const possible = window.isSecureContext && !isStandalone() && (installOffered() || isAppleMobile());
    banner.hidden = bannerDismissed || !possible;
  }

  function installedState() {
    install.hidden = isStandalone();
    if (isStandalone()) {
      guidance.hidden = true;
      install.setAttribute('aria-expanded', 'false');
    }
    bannerState();
  }

  // The browser's install prompt can be used once; afterwards show written guidance.
  async function usePrompt(onFallback) {
    if (!installOffered()) return onFallback();
    if (!await useInstallOffer()) onFallback();
  }

  install.addEventListener('click', async () => {
    install.disabled = true;
    try {
      await usePrompt(showGuide);
    } finally {
      install.disabled = false;
    }
  });
  bannerOpen.addEventListener('click', async () => {
    if (!installOffered()) {
      bannerText.textContent = guideText();
      bannerOpen.hidden = true;
      return;
    }
    let declined = false;
    await usePrompt(() => { declined = true; });
    if (!declined) {
      banner.hidden = true;
      return;
    }
    bannerText.textContent = 'Aterus was not installed. You can install it any time from Settings.';
    bannerOpen.hidden = true;
  });
  dismiss.addEventListener('click', () => {
    bannerDismissed = true;
    banner.hidden = true;
  });
  closeGuide.addEventListener('click', () => {
    guidance.hidden = true;
    install.setAttribute('aria-expanded', 'false');
    install.focus();
  });
  // The offer is taken first, then this screen's buttons follow it: both listen to the same
  // window, and a listener added first runs first. No lasting subscription, so a screen that
  // is built again does not leave the old one behind still answering.
  watchInstallOffer(window);
  window.addEventListener('beforeinstallprompt', installedState);
  window.addEventListener('appinstalled', () => {
    install.hidden = true;
    guidance.hidden = true;
    banner.hidden = true;
  });
  if (displayMode.addEventListener) displayMode.addEventListener('change', installedState);
  installedState();

  function updateReady() {
    if (registration && registration.waiting && navigator.serviceWorker.controller) update.hidden = false;
  }
  reload.addEventListener('click', () => {
    if (!registration || !registration.waiting) return;
    reloadRequested = true;
    reload.disabled = true;
    reload.textContent = 'Applying update…';
    registration.waiting.postMessage({type: 'ATERUS_ACTIVATE_UPDATE'});
  });
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloadRequested) window.location.reload();
    });
    navigator.serviceWorker.register('/sw.js').then(result => {
      registration = result;
      updateReady();
      registration.addEventListener('updatefound', () => {
        const worker = registration.installing;
        if (worker) worker.addEventListener('statechange', updateReady);
      });
    }).catch(() => {
      // Agent access remains usable when installation/offline shell is unavailable.
      install.title = 'Offline installation is unavailable in this browser';
    });
  }
}
