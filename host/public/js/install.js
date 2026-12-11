// Whether Aterus is running as an installed app, and how to install it on this device. The
// words live here once: Settings, the in-flow banner and the Finish setting up card all read
// them from this module, so phone guidance never drifts between screens.
// In a browser `window` is the global, so these read the same object either way; the fixtures
// for these screens set one or the other, which is why both are tried.
const view = () => globalThis.window || globalThis;
const from = name => view()[name] ?? globalThis[name];

export function homeScreenApp() {
  const nav = from('navigator') || {};
  return nav.standalone === true || !!from('matchMedia')?.('(display-mode: standalone)')?.matches;
}

export function appleMobile() {
  const nav = from('navigator') || {};
  return /iPhone|iPad|iPod/.test(nav.userAgent || '') || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
}

const GUIDE = {
  insecure: 'To install on your phone, open the authenticated HTTPS address configured for your Mac, then pair this device. A local HTTP address cannot provide phone installation.',
  apple: 'On iPhone or iPad, open Aterus in Safari. Tap Share, then Add to Home Screen (or More → Add to Home Screen), and tap Add. Open the new Aterus icon and pair it with your Mac if requested. Keep your Mac awake and connected.',
  other: 'Open your browser menu and choose Install Aterus or Add to Home Screen if offered. Installation support varies by browser. You can also bookmark this address. Keep your Mac awake and connected.',
};

export function installSteps() {
  if (!from('isSecureContext')) return GUIDE.insecure;
  return appleMobile() ? GUIDE.apple : GUIDE.other;
}

// What to do when this device has blocked notifications for Aterus. On iPhone and iPad a Home
// Screen web app keeps its own entry in Settings → Notifications once it has asked
// (https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/, and Apple's own
// "Change notification settings on iPhone"); a web app that was never added from Safari has no
// entry, so adding it again is the way back.
export function allowAgainSteps() {
  if (appleMobile()) {
    return 'On iPhone or iPad, open Settings, tap Notifications, find Aterus in the list and turn on Allow Notifications. '
      + 'If Aterus is not in that list, remove its Home Screen icon, add it again from Safari, and turn alerts on here.';
  }
  return 'Allow them in this device\'s settings, then try again.';
}
