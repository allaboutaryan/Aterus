// Theme bootstrap. A plain (non-module) script loaded in <head> before the stylesheets,
// so the page never flashes the wrong theme. Stores only "light", "dark" or "system"
// in localStorage['aterus-theme']; nothing else is persisted here.
(function () {
  'use strict';
  var KEY = 'aterus-theme';
  var CHOICES = ['light', 'dark', 'system'];
  var media = window.matchMedia('(prefers-color-scheme: dark)');
  var preference = 'system';

  // A page states its browser-chrome colour per scheme, and that is what a browser with
  // JavaScript off goes by. Read those once, before anything here rewrites them, so the
  // palette stays in the page instead of in this shared script. Pages that declare a
  // single plain meta instead fall back to the values below.
  function declared(theme, fallback) {
    var meta = document.querySelector('meta[name="theme-color"][media*="' + theme + '"]');
    return meta ? meta.getAttribute('content') : fallback;
  }
  // The fallbacks are the APP's two background colours (host/public/css/tokens.css --bg), not the
  // website's: the app shell declares one plain theme-color meta, so it is the page that reaches
  // them, and host/tests/test_tokens.cjs compares what is set here against its own tokens. The
  // website's pages declare both scoped metas and never fall back at all.
  var THEME_COLOR = {
    light: declared('light', '#18231c'),
    dark: declared('dark', '#0f1612'),
  };

  try {
    var stored = window.localStorage.getItem(KEY);
    if (CHOICES.indexOf(stored) >= 0) preference = stored;
  } catch (error) {
    // Storage can be blocked (private browsing); follow the system theme.
  }

  // Screenshots ship as a light and a dark copy, and <picture> chooses between them from
  // the system scheme alone. When the reader has picked a theme instead, aim those
  // sources at the pick; the other copy is only fetched once that happens.
  function retheme(theme) {
    var sources = document.querySelectorAll('source[data-theme-src]');
    for (var i = 0; i < sources.length; i++) {
      sources[i].media = preference === 'system' ? '(prefers-color-scheme: dark)'
        : theme === 'dark' ? 'all' : 'not all';
    }
  }

  function apply() {
    var theme = preference === 'system' ? (media.matches ? 'dark' : 'light') : preference;
    document.documentElement.dataset.theme = theme;
    // Every theme-color meta has to agree: a media-scoped one that the system matches
    // would otherwise be the one the browser used, over the reader's choice.
    var metas = document.querySelectorAll('meta[name="theme-color"]');
    for (var i = 0; i < metas.length; i++) {
      metas[i].setAttribute('content', THEME_COLOR[theme]);
      metas[i].removeAttribute('media');
    }
    retheme(theme);
    mark(theme);
    return theme;
  }

  // The toggle in the app bar. Its accessible name stays "Dark theme" and aria-pressed carries
  // the state, which is how a two-state button is read out; swapping the name as well would
  // announce the change twice and disagree with itself halfway through.
  function mark(theme) {
    var buttons = document.querySelectorAll('[data-theme-toggle]');
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].setAttribute('aria-pressed', theme === 'dark' ? 'true' : 'false');
    }
  }

  // The button ships hidden, so a reader with no JavaScript never meets a control that cannot
  // work, and it is revealed here. It flips between light and dark only: "system" is where a
  // first visit starts, not a third stop on a two-state button.
  function wire() {
    var buttons = document.querySelectorAll('[data-theme-toggle]');
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].hidden = false;
      buttons[i].addEventListener('click', function () {
        window.AterusTheme.set(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
      });
    }
    mark(document.documentElement.dataset.theme);
  }

  media.addEventListener('change', function () {
    if (preference === 'system') apply();
  });

  window.AterusTheme = {
    preference: function () { return preference; },
    current: function () { return document.documentElement.dataset.theme; },
    set: function (choice) {
      if (CHOICES.indexOf(choice) < 0) throw new Error('Unknown theme');
      preference = choice;
      try {
        window.localStorage.setItem(KEY, choice);
      } catch (error) {
        // Not persisted, but still applied to this page.
      }
      return apply();
    },
  };
  apply();
  // This runs in <head>, so on the first pass there is no toggle to wire and no <picture>
  // source to aim yet.
  function ready() {
    retheme(document.documentElement.dataset.theme);
    wire();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready);
  else ready();
})();
