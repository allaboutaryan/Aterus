'use strict';
// Get started: name the computer the visitor is on, and mark its section. Detection is a
// convenience only — all three platforms stay on the page, in the document, one tap away, so a
// wrong guess costs a tap and never hides anything.
(() => {
  const byId = id => document.getElementById(id);
  const word = byId('start-os'), note = byId('start-detected'), switcher = byId('start-switch');
  if (!word || !note || !switcher) return;
  // userAgentData.platform is the modern, unfrozen answer; navigator.platform is the fallback
  // every browser still has. The user agent string is read last, and only for the mobile case.
  const data = navigator.userAgentData;
  const platform = (data && data.platform) || navigator.platform || '';
  const agent = navigator.userAgent || '';
  const mobile = data ? data.mobile === true : /Android|iPhone|iPad|iPod/.test(agent);
  // One source, in order of authority: whichever platform the browser gave, and the user agent
  // string only when it gave none. Reading both at once lets a Mac's user agent outvote a
  // platform that plainly says Windows.
  const source = platform || agent;
  const id = mobile ? null
    : /Mac|iPhone|iPad|iPod/i.test(source) ? 'mac'
    : /Win/i.test(source) ? 'windows'
    : /Linux|X11|CrOS|Android/i.test(source) ? 'linux'
    : null;
  if (mobile) {
    // A phone cannot run the host. Saying so is more use than guessing a desktop platform.
    note.textContent = 'Aterus runs on your computer, not on this phone. Open this page there — or if your computer is already running it, use “I already have Aterus” below.';
    return;
  }
  const section = id && byId(id);
  if (!section) return;
  // Named here rather than read off the headings: the browser cannot tell an Apple Silicon Mac
  // from an Intel one, so the page must not claim it can.
  const NAMES = {mac: 'Mac', windows: 'Windows PC', linux: 'Linux computer'};
  const others = Object.keys(NAMES).filter(other => other !== id).map(other => NAMES[other]);
  word.textContent = NAMES[id];
  note.textContent = 'This looks like a ' + NAMES[id] + '. If that is wrong, the ' +
    others.join(' and the ') + ' steps are on this page too.';
  section.classList.add('is-detected');
  const link = switcher.querySelector('a[href="#' + id + '"]');
  if (link) link.classList.add('is-detected');
})();
