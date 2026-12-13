'use strict';
(() => {
  const byId = id => document.getElementById(id);
  const install = byId('install-app'), guide = byId('install-guide');
  const mode = window.matchMedia('(display-mode: standalone)');
  let prompt = null, registration = null, reload = false;
  // Every page registers the service worker; only the home page has the install and notice controls.
  const controls = Boolean(install && guide);
  function standalone() {
    if (mode.matches || navigator.standalone === true) {
      install.hidden = true; guide.hidden = true;
    }
  }
  function instructions() {
    const apple = /iPhone|iPad|iPod/.test(navigator.userAgent || '') ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    byId('install-instructions').textContent = !window.isSecureContext
      ? 'Installation requires HTTPS. Open the published Aterus website in your browser.'
      : apple
        ? 'On iPhone or iPad: open this page in Safari, tap Share, choose Add to Home Screen, then Add. For terminal control, repeat on your paired computer’s HTTPS page. If opened inside another app, open in Safari first.'
        : 'In Chrome or Edge, open the browser menu and choose Install Aterus or Add to Home Screen if offered. For terminal control, install your paired computer’s HTTPS page too.';
    guide.hidden = false;
    install.setAttribute('aria-expanded', 'true');
  }
  if (controls) {
    install.addEventListener('click', async () => {
      if (!prompt) return instructions();
      const current = prompt; prompt = null; install.disabled = true;
      try {
        await current.prompt();
        if ((await current.userChoice).outcome !== 'accepted') instructions();
      } catch (_) { instructions(); }
      finally { install.disabled = false; }
    });
    byId('close-install').addEventListener('click', () => {
      guide.hidden = true; install.setAttribute('aria-expanded', 'false'); install.focus();
    });
    window.addEventListener('beforeinstallprompt', event => {
      event.preventDefault(); prompt = event; standalone();
    });
    window.addEventListener('appinstalled', () => { prompt = null; install.hidden = true; guide.hidden = true; });
    mode.addEventListener?.('change', standalone);
    standalone();
  }
  function connection() {
    if (!byId('connection-notice')) return;
    const offline = navigator.onLine === false;
    byId('connection-notice').hidden = !offline;
    byId('connection-notice').textContent = offline
      ? 'You’re offline. Setup guidance is available; reconnect to open your computer or download the host.' : '';
  }
  window.addEventListener('offline', connection);
  window.addEventListener('online', connection);
  connection();
  function updateReady() {
    if (byId('update-notice') && registration?.waiting && navigator.serviceWorker.controller) byId('update-notice').hidden = false;
  }
  byId('apply-update')?.addEventListener('click', () => {
    if (!registration?.waiting) return;
    reload = true; byId('apply-update').disabled = true;
    registration.waiting.postMessage({type:'ATERUS_PORTAL_UPDATE'});
  });
  // Everything the pages say about a release comes from published.json, which describes the
  // latest PUBLISHED release and nothing else: the size and SHA-256 beside the download, the
  // version, whether it is still a development build, and the recorded test counts. It is
  // deliberately not releases.json — that file describes whatever is being built next, and a
  // version nobody can download yet has no business on a public page. Nothing here is typed
  // into the HTML, so none of it can drift from the release it names.
  const release = byId('platform-release'), counts = byId('test-counts'), shown = byId('mac-version');
  if ((byId('mac-sha') || release || counts || shown) && typeof fetch === 'function') {
    fetch('published.json', {cache: 'no-cache'}).then(response => (response.ok ? response.json() : null)).then(data => {
      const mac = data?.artifacts?.find(item => item.file === 'Aterus-mac-arm64.zip');
      const version = /^\d+\.\d+\.\d+$/.test(data?.version || '') ? data.version : null;
      if (byId('mac-sha') && mac && /^[0-9a-f]{64}$/.test(mac.sha256) && Number.isFinite(mac.size_bytes)) {
        byId('mac-size').textContent = '· ' + Math.round(mac.size_bytes / 1048576) + ' MB';
        byId('mac-sha').textContent = mac.sha256;
      }
      if (shown && version) shown.textContent = ' · v' + version;
      if (release && version) {
        release.textContent = ' v' + version + (data.stage === 'development' ? ' · development build' : '');
      }
      const result = data?.host_test_result, checks = data?.security_regressions_passed;
      if (counts && result && [result.total, result.passed, result.skipped, checks].every(Number.isInteger)) {
        counts.textContent = 'Checked in an isolated container: ' + result.passed + ' of ' + result.total +
          ' host tests passed, ' + result.skipped + ' skipped, and ' + checks + ' security regression checks passed. ';
      }
    }).catch(() => {});
  }
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (reload) window.location.reload(); });
    navigator.serviceWorker.register('/sw.js').then(result => {
      registration = result; updateReady();
      result.addEventListener('updatefound', () => {
        result.installing?.addEventListener('statechange', updateReady);
      });
    }).catch(() => { if (install) install.title = 'Offline installation is unavailable in this browser'; });
  }
})();
