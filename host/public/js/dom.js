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
