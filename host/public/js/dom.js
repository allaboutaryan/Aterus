// Small DOM helpers shared by every view. No framework, no runtime dependencies.
import {problemText} from './problems.js';

export const $ = id => document.getElementById(id);

export function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function option(label, value) {
  const node = element('option', '', label);
  node.value = value;
  return node;
}

// Write text only when it changes, so live regions do not repeat themselves.
export function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

export function toast(text) {
  const box = $('toast');
  box.textContent = text;
  box.classList.remove('hidden');
  setTimeout(() => box.classList.add('hidden'), 4500);
}

// Hide the toast only if it still shows this text, so a newer message is never cut short.
export function clearToast(text) {
  const box = $('toast');
  if (box.textContent === text) box.classList.add('hidden');
}

// Wrap an async handler so failures show in an alert region (or a toast).
export function protect(handler, errorId) {
  return async event => {
    try {
      await handler(event);
    } catch (error) {
      // A 401 already took the user to the sign-in screen, which explains it.
      if (error.status === 401) return;
      const text = problemText(error);
      if (errorId) $(errorId).textContent = text;
      else toast(text);
    }
  };
}

// Android's Back button navigates the page. It does not close a sheet standing over it, so
// Back there means leaving the work underneath instead of putting away what is on top of it.
// A sheet therefore puts one entry in the history when it opens and takes that entry back when
// it closes: Back lands on closing the sheet, and the work is still there behind it. The entry
// keeps the same address, so the router sees no route change and nothing is drawn again.
// Escape, and the sheet's own buttons, are untouched: they close it and the entry goes back.
const sheets = [];
let givenBack = 0;
// The window this is listening to, rather than a flag saying it listened once: a page has one
// window, and binding to whichever existed first would quietly answer to the wrong one.
const watched = new WeakSet();

function closeTopSheet() {
  // An entry this module handed back itself; that is the tidy-up, not someone pressing Back.
  if (givenBack > 0) {
    givenBack--;
    return;
  }
  const dialog = sheets.pop();
  if (dialog?.open) dialog.close();
}

export function openSheet(dialog) {
  if (dialog.open) return;
  dialog.showModal();
  const view = globalThis.window;
  if (!view?.addEventListener || typeof history === 'undefined') return;
  if (!watched.has(view)) {
    watched.add(view);
    view.addEventListener('popstate', closeTopSheet);
  }
  sheets.push(dialog);
  history.pushState({sheet: sheets.length}, '', location.pathname + location.search + location.hash);
  dialog.addEventListener('close', () => {
    const index = sheets.indexOf(dialog);
    // Back has already taken it off the stack, and with it the entry it added.
    if (index === -1) return;
    sheets.splice(index, 1);
    givenBack++;
    history.back();
  }, {once: true});
}
