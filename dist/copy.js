// Copy buttons for the command and prompt blocks.
//
// Always visible, never hover-only, and never smaller than a 48 px target: a control that
// appears only under a pointer cannot be reached by touch or by keyboard. Every result is
// announced through one shared live region, so the feedback is not the label swap alone.
'use strict';
(() => {
  const buttons = Array.from(document.querySelectorAll('[data-copy]'));
  if (!buttons.length) return;
  const live = document.createElement('p');
  live.className = 'visually-hidden';
  live.setAttribute('role', 'status');
  document.body.appendChild(live);

  for (const button of buttons) {
    // A copy block holds a <pre>; one command on the install page is a <code> on its own.
    const block = button.closest('.copy-block, .command');
    const source = block && block.querySelector('pre, code');
    if (!source) continue;
    const label = button.textContent;
    button.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(source.textContent);
        button.textContent = 'Copied';
        live.textContent = 'Copied to the clipboard.';
        setTimeout(() => { button.textContent = label; }, 2000);
      } catch (error) {
        // Clipboard refused (an insecure page, or permission denied): select it instead.
        const range = document.createRange();
        range.selectNodeContents(source);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        live.textContent = 'The text is selected. Press Command-C, or Control-C, to copy it.';
      }
    });
  }
})();
