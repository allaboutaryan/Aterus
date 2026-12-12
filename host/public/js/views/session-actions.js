// Session actions any signed-in device may take: rename (from the ⋯ menu) and archive (from
// the ended card). Deleting is the owner's, from the Archived sheet on the Sessions page.
import {api} from '../api.js';
import {pageTitle} from '../attention.js';
import {$, openSheet, protect, setText, toast} from '../dom.js';
import {updateListed} from './session-list.js';

const TITLE_LIMIT = 120;

export function bindSessionActions({view, refresh, leave}) {
  const dialog = $('session-rename-dialog');
  const field = $('session-rename-input');

  $('menu-rename').onclick = () => {
    if ($('session-menu').open) $('session-menu').close();
    if (!view.selected) return;
    field.value = view.selected.title;
    setText($('session-rename-error'), '');
    openSheet(dialog);
    field.focus();
    field.select?.();
  };
  $('session-rename-cancel').onclick = () => dialog.close();
  $('session-rename-form').onsubmit = protect(async event => {
    event.preventDefault();
    const session = view.selected;
    if (!session) return dialog.close();
    const title = String(field.value || '').trim();
    // The computer checks again; this only saves a round trip.
    if (!title || title.length > TITLE_LIMIT) throw new Error('Use a name of 1 to ' + TITLE_LIMIT + ' characters.');
    await api('/api/sessions/rename', {id: session.id, title});
    session.title = title;
    updateListed(session.id, {title});
    if (view.selected === session) {
      $('session-heading').textContent = title;
      pageTitle(title + ' · Aterus');
    }
    dialog.close();
    $('session-heading').focus();
    await refresh();
  }, 'session-rename-error');

  $('ended-archive').onclick = protect(async () => {
    const session = view.selected;
    if (!session) return;
    await api('/api/sessions/archive', {id: session.id});
    updateListed(session.id, null);
    leave();
    toast('Archived “' + session.title + '”. Find it under Archived on Sessions.');
    await refresh();
  }, 'terminal-error');
}
