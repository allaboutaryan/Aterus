// The mock terminal on the home page.
//
// The whole transcript is in the HTML from the first paint, so a reader without JavaScript, a
// screen reader and a search engine all get the complete thing. This file only hides the lines
// again and brings them back one at a time, and it does nothing at all when the visitor has
// asked for less motion. No command here runs anywhere: the "Yes, run it" button plays the
// rest of the demo and says so.
'use strict';
(() => {
  const list = document.getElementById('demo-lines');
  const yes = document.getElementById('demo-yes');
  const replay = document.getElementById('demo-replay');
  if (!list || !yes || !replay) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    // Everything is already visible; a Replay button would have nothing to replay.
    replay.hidden = true;
    return;
  }

  const lines = Array.from(list.children);
  const asked = lines.filter(line => !line.classList.contains('after'));
  const after = lines.filter(line => line.classList.contains('after'));
  let timer = 0;

  function run(queue, done) {
    clearTimeout(timer);
    const step = index => {
      if (index >= queue.length) return done();
      queue[index].classList.add('is-shown');
      // The transcript is taller than its box, so the terminal follows its own output.
      list.scrollTop = list.scrollHeight;
      timer = setTimeout(() => step(index + 1), 90);
    };
    step(0);
  }

  function reset() {
    clearTimeout(timer);
    list.classList.add('is-stepped');
    lines.forEach(line => line.classList.remove('is-shown'));
    list.scrollTop = 0;
    yes.disabled = true;
    run(asked, () => { yes.disabled = false; });
  }

  yes.addEventListener('click', () => {
    yes.disabled = true;
    run(after, () => {});
  });
  replay.addEventListener('click', reset);

  // Start once, when the section has actually been looked at.
  if (typeof IntersectionObserver !== 'function') return;
  const watcher = new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    watcher.disconnect();
    reset();
  }, {threshold: 0.4});
  watcher.observe(list);
})();
