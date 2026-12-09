// Theme bootstrap. A plain (non-module) script loaded in <head> before the stylesheets,
// so the page never flashes the wrong theme. Stores only "light", "dark" or "system"
// in localStorage['aterus-theme']; nothing else is persisted here.
(function () {
  'use strict';
  var KEY = 'aterus-theme';
  var CHOICES = ['light', 'dark', 'system'];
  // Browser chrome colour: the existing light value, and --bg in the dark theme.
  var THEME_COLOR = {light: '#18231c', dark: '#0f1612'};
  var media = window.matchMedia('(prefers-color-scheme: dark)');
  var preference = 'system';

  try {
    var stored = window.localStorage.getItem(KEY);
    if (CHOICES.indexOf(stored) >= 0) preference = stored;
  } catch (error) {
    // Storage can be blocked (private browsing); follow the system theme.
  }

  function apply() {
    var theme = preference === 'system' ? (media.matches ? 'dark' : 'light') : preference;
    document.documentElement.dataset.theme = theme;
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', THEME_COLOR[theme]);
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
})();
