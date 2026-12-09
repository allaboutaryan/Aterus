// Installable app support: visible-viewport tracking for phone keyboards, install
// guidance (Settings, plus a dismissible in-flow banner), offline notice and an
// update notice that never reloads unasked. Nothing here floats over content.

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

const GUIDE = {
  insecure: 'To install on your phone, open the authenticated HTTPS address configured for your Mac, then pair this device. A local HTTP address cannot provide phone installation.',
  apple: 'On iPhone or iPad, open Aterus in Safari. Tap Share, then Add to Home Screen (or More → Add to Home Screen), and tap Add. Open the new Aterus icon and pair it with your Mac if requested. Keep your Mac awake and connected.',
  other: 'Open your browser menu and choose Install Aterus or Add to Home Screen if offered. Installation support varies by browser. You can also bookmark this address. Keep your Mac awake and connected.',
};

export function startPwa() {
  trackViewport();
  const byId = id => document.getElementById(id);
  const connection = byId('pwa-connection');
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

  let installPrompt = null;
  let registration = null;
  let reloadRequested = false;
  // Dismissal lasts for this page session only; nothing is stored.
  let bannerDismissed = false;
  const displayMode = window.matchMedia('(display-mode: standalone)');
  const isStandalone = () => displayMode.matches || navigator.standalone === true;
  const isAppleMobile = () => /iPhone|iPad|iPod/.test(navigator.userAgent || '')
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  const guideText = () => (!window.isSecureContext ? GUIDE.insecure : isAppleMobile() ? GUIDE.apple : GUIDE.other);

  function showGuide() {
    instructions.textContent = guideText();
    guidance.hidden = false;
    install.setAttribute('aria-expanded', 'true');
  }

  // Offer the banner only where installing is possible and not done yet.
  function bannerState() {
    const possible = window.isSecureContext && !isStandalone() && (installPrompt !== null || isAppleMobile());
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
    if (!installPrompt) return onFallback();
    const prompt = installPrompt;
    installPrompt = null;
    try {
      await prompt.prompt();
      const result = await prompt.userChoice;
      if (result.outcome !== 'accepted') onFallback();
    } catch (_) {
      onFallback();
    }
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
    if (!installPrompt) {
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
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    installPrompt = event;
    installedState();
  });
  window.addEventListener('appinstalled', () => {
    installPrompt = null;
    install.hidden = true;
    guidance.hidden = true;
    banner.hidden = true;
  });
  if (displayMode.addEventListener) displayMode.addEventListener('change', installedState);
  installedState();

  function connectionState(restored = false) {
    connection.hidden = navigator.onLine !== false && !restored;
    connection.textContent = navigator.onLine === false
      ? 'Offline. Your Mac sessions cannot be controlled until this device reconnects.'
      : 'Network connection restored. Open sessions will retry the Mac connection.';
    connection.classList.toggle('offline', navigator.onLine === false);
  }
  window.addEventListener('offline', () => connectionState());
  window.addEventListener('online', () => connectionState(true));
  connectionState();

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
