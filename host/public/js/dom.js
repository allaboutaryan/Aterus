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
// A sheet therefore puts one entry in the history when it opens, at the same address, so the
// router sees no route change and nothing is drawn again; Back then lands on closing the
// sheet, and the work is still there behind it. Escape and the sheet's own buttons are
// untouched: they close it, and the entry goes back with it.
//
// Two things make the bookkeeping less obvious than it looks. A dialog fires its close event
// in a later task, and that one event reaches every close listener there is by the time it is
// dispatched -- so a sheet closed and at once opened again, Cancel then the same button, can
// have the second opening's listener answer the first opening's event. Nothing here counts
// events, then: one listener per dialog, and what is still open decides. Entries are given
// back when the last sheet closes, however the closes were ordered.
//
// And a sheet that starts something navigates: the new page's entry sits on top of ours, and
// that Back belongs to the page. Entries go back only while the top one is still ours. An
// entry left behind that way is one worth having -- its address is the page they came from.
const stack = [];
let outstanding = 0;
let ignorePops = 0;
const watched = new WeakSet();
const bound = new WeakSet();

function reclaim() {
  // Drop every sheet that is no longer on screen, then give back what we pushed for them --
  // but only once none of ours is left open, and only while the top entry is still ours.
  for (let index = stack.length - 1; index >= 0; index--) if (!stack[index].open) stack.splice(index, 1);
  if (stack.length || !outstanding) return;
  // Our entry is no longer the top one: something the sheet started has navigated on top of it.
  // That entry can never be given back, and it must not be remembered either -- a count carried
  // past this point is spent by the next sheet to close, which steps back through the new
  // page's own entry and takes the reader out of the page they are on.
  if (globalThis.history?.state?.sheet !== true) {
    outstanding = 0;
    return;
  }
  const count = outstanding;
  outstanding = 0;
  ignorePops++;
  history.go(-count);
}

function closeTopSheet() {
  // An entry this module handed back itself; that is the tidy-up, not someone pressing Back.
  if (ignorePops > 0) {
    ignorePops--;
    return;
  }
  if (!outstanding) return;
  outstanding--;
  const dialog = stack.pop();
  if (dialog?.open) dialog.close();
}

// A sheet whose own action opens a page: the new page pushes its entry while ours is still on
// its way back, and a traversal already queued lands on the new page's entry instead of ours.
// Proven in Chromium: push, push, go(-1), push ends on the FIRST address, with the new entry
// eaten. So a sheet that starts something gives its entries up instead of reclaiming them --
// one extra Back that stays on the same address, rather than the reader thrown off the page
// they have just opened. Called before closing, by the sheet that is about to navigate.
export function leaveSheetEntries() {
  outstanding = 0;
  stack.length = 0;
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
  if (!bound.has(dialog)) {
    bound.add(dialog);
    dialog.addEventListener('close', reclaim);
  }
  // Entries owed from before a navigation are not owed any more: see reclaim().
  if (!stack.length && outstanding && history.state?.sheet !== true) outstanding = 0;
  stack.push(dialog);
  outstanding++;
  history.pushState({sheet: true}, '', location.pathname + location.search + location.hash);
}
