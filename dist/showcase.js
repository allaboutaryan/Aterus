// The showcase wall and its lightbox.
//
// Two jobs, both of them small. The wall of screenshots behind the hero drifts only when a
// script is running and the visitor has not asked for less motion, and a visible Pause button
// stops it (WCAG 2.2.2). The grid below opens any screen at full size in a native <dialog>:
// showModal() provides the focus trap, the inert background, Escape, and focus back to the
// tile that was opened, so there is no trap code here to get wrong.
'use strict';
(() => {
  const byId = id => document.getElementById(id);
  const quiet = window.matchMedia('(prefers-reduced-motion: reduce)');

  // The wall is static markup until this runs, so a page without JavaScript never moves either.
  const wall = byId('wall'), pause = byId('wall-pause');
  if (wall && pause && !quiet.matches) {
    wall.classList.add('is-playing');
    pause.hidden = false;
    pause.addEventListener('click', () => {
      pause.setAttribute('aria-pressed', String(wall.classList.toggle('is-paused')));
    });
  }

  const dialog = byId('lightbox');
  const tiles = Array.from(document.querySelectorAll('.tile'));
  if (!dialog || !tiles.length || typeof dialog.showModal !== 'function') return;
  const image = byId('lightbox-image'), caption = byId('lightbox-caption'), count = byId('lightbox-count');
  const dark = window.matchMedia('(prefers-color-scheme: dark)');
  let at = 0;

  // The tiles are small copies; the full-size file is only ever fetched here, on demand.
  function show(index) {
    at = (index + tiles.length) % tiles.length;
    const tile = tiles[at];
    const text = tile.querySelector('.tile-caption').textContent;
    image.src = 'media/' + tile.dataset.shot + (dark.matches ? '-dark' : '-light') + '.webp';
    image.width = tile.dataset.width;
    image.height = tile.dataset.height;
    image.alt = text;
    caption.textContent = text;
    count.textContent = (at + 1) + ' of ' + tiles.length;
  }

  tiles.forEach((tile, index) => tile.addEventListener('click', () => {
    show(index);
    dialog.showModal();
    byId('lightbox-close').focus();
  }));
  byId('lightbox-close').addEventListener('click', () => dialog.close());
  byId('lightbox-prev').addEventListener('click', () => show(at - 1));
  byId('lightbox-next').addEventListener('click', () => show(at + 1));
  dialog.addEventListener('keydown', event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    show(at + (event.key === 'ArrowRight' ? 1 : -1));
  });
  // A click on the backdrop lands on the dialog itself, never on anything inside it.
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  dark.addEventListener('change', () => { if (dialog.open) show(at); });
})();
