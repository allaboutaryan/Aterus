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
    return theme;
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
  // This runs in <head>, so on the first pass there are no <picture> sources to aim yet.
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      retheme(document.documentElement.dataset.theme);
    });
  }
})();
