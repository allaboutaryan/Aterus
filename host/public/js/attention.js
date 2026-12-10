// "Needs you": sessions whose agent asked an approval question since the last input. The host
// decides from verified prompt text and sends a flag only. Every signal here needs no
// permission: the page title, the Home Screen app badge, a dot on Sessions, and one polite
// announcement per question.
import {$, element, setText} from './dom.js';

let base = '';
let count = 0;
// Sessions already announced in their current episode; cleared once the question is answered.
const announced = new Set();

function applyTitle() {
  if (typeof document === 'undefined') return;
  document.title = (count ? '(' + count + ') ' : '') + base;
}

// Every page sets its title here, so the count stays in front of it.
export function pageTitle(text) {
  base = text;
  applyTitle();
}

function badge(number) {
  const nav = globalThis.navigator;
  try {
    const result = number ? nav?.setAppBadge?.(number) : nav?.clearAppBadge?.();
    result?.catch?.(() => {});
  } catch (_) {
    // Not supported here; the other signals still show.
  }
}

export function showAttention(sessions) {
  const waiting = sessions.filter(session => session.attention);
  if (!base) base = String(globalThis.document?.title || 'Aterus').replace(/^\(\d+\) /, '');
  if (waiting.length !== count) badge(waiting.length);
  count = waiting.length;
  applyTitle();
  const dot = $('sessions-dot');
  const words = count ? ', ' + count + (count === 1 ? ' session needs you' : ' sessions need you') : '';
  dot.hidden = !count;
  // Part of the Sessions link's name; not a live region, so redrawing it says nothing.
  dot.replaceChildren(...(count ? [element('span', 'visually-hidden', words)] : []));
  const ids = new Set(waiting.map(session => session.id));
  for (const id of announced) if (!ids.has(id)) announced.delete(id);
  const fresh = waiting.filter(session => !announced.has(session.id));
  fresh.forEach(session => announced.add(session.id));
  if (!fresh.length) return;
  const text = fresh.map(session => session.title + ' needs you.').join(' ');
  const region = $('attention-announce');
  // The same words again (a new question from the same session) are only re-read if they change.
  setText(region, region.textContent === text ? text + '\u00a0' : text);
}

// After sign-out nothing is waiting on this device.
export function forgetAttention() {
  announced.clear();
  showAttention([]);
}
