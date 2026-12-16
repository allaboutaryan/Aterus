// Expand all, on the FAQ page.
//
// Every answer is a <details>, so each one already opens and closes on its own, with the
// keyboard behaviour the browser gives it and no script at all. This file adds only the one
// thing HTML cannot do by itself: opening and closing all of them at once. The button is
// written hidden and revealed here, so a reader without JavaScript is never shown a control
// that would do nothing.
'use strict';
(() => {
  const button = document.getElementById('faq-expand');
  const items = document.querySelectorAll('details.faq-item');
  if (!button || !items.length) return;
  button.hidden = false;

  // One label, one meaning: it says what the next press will do.
  const apply = open => {
    items.forEach(item => { item.open = open; });
    button.textContent = open ? 'Collapse all' : 'Expand all';
  };

  button.addEventListener('click', () => {
    apply(button.textContent === 'Expand all');
  });

  // Opening or closing one answer by hand can make the label a lie. Keep it honest.
  items.forEach(item => item.addEventListener('toggle', () => {
    const every = Array.prototype.every.call(items, other => other.open);
    button.textContent = every ? 'Collapse all' : 'Expand all';
  }));
})();
