// Project files for the open session: list, text preview, download, upload, and putting a
// file's path into the message box. The host enforces every file rule; this view only
// presents the results.
import {api} from '../api.js';
import {$, element, protect} from '../dom.js';
import {resetComposer} from './session-tools.js';
import {showTab, terminalState} from './terminal.js';

const UPLOAD_LIMIT = 4 * 1024 * 1024;
const fileUrl = (route, sid, path) => route + '?id=' + sid + '&path=' + encodeURIComponent(path);

// A visible word plus words for screen readers, so every name says which file it is for.
function named(node, visible, hidden) {
  node.append(element('span', '', visible), element('span', 'visually-hidden', hidden));
  return node;
}

// The file the open preview belongs to, so Close can return focus to it.
let previewOpener = null;

function closePreview() {
  $('file-preview-panel').hidden = true;
  $('file-preview').textContent = '';
  // The list may have been redrawn since: then the first file takes focus.
  const target = previewOpener?.isConnected === false ? $('file-list').querySelector?.('button') : previewOpener;
  target?.focus();
  previewOpener = null;
}

// The relative path the list already shows, added to whatever is in the box. Nothing is sent.
function insertPath(path) {
  const field = $('terminal-input');
  const text = String(field.value || '');
  field.value = text + (text && !/\s$/.test(text) ? ' ' : '') + path + ' ';
  showTab('output');
  resetComposer();
  field.focus();
}

function fileRow(sid, file) {
  const row = element('div', 'project-file');
  const label = file.path + ' · ' + Math.ceil(file.size / 1024) + ' KB';
  const preview = element('button', 'link-button file-name', label);
  preview.type = 'button';
  preview.onclick = protect(async () => {
    const result = await api(fileUrl('/api/preview', sid, file.path));
    if (terminalState.selected?.id !== sid) return;
    $('file-preview-name').textContent = label;
    $('file-preview').setAttribute('aria-label', 'Preview of ' + file.path);
    $('file-preview').textContent = result.text + (result.truncated ? '\n[Preview truncated]' : '');
    $('file-preview-panel').hidden = false;
    previewOpener = preview;
  }, 'terminal-error');
  const insert = named(element('button', 'secondary file-action'), 'Insert path', ' ' + file.path + ' into message');
  insert.type = 'button';
  insert.onclick = () => insertPath(file.path);
  const download = named(element('a', 'file-action'), 'Download', ' ' + file.path);
  download.href = fileUrl('/api/file', sid, file.path);
  download.download = file.path.split('/').pop();
  row.append(preview, insert, download);
  return row;
}

export async function loadFiles() {
  const sid = terminalState.selected.id;
  showTab('files');
  $('file-preview-panel').hidden = true;
  $('file-preview').textContent = '';
  const files = await api('/api/files?id=' + sid);
  if (terminalState.selected?.id !== sid) return;
  $('file-list').replaceChildren(...files.map(file => fileRow(sid, file)));
  if (!files.length) $('file-list').textContent = 'No visible project files.';
}

function toBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

async function upload() {
  const input = $('upload-file');
  const file = input.files[0];
  const sid = terminalState.selected?.id;
  if (!file || !sid) return;
  if (file.size > UPLOAD_LIMIT) throw new Error('Upload limit is 4 MiB');
  input.disabled = true;
  $('upload-status').textContent = 'Uploading…';
  try {
    const data = toBase64(new Uint8Array(await file.arrayBuffer()));
    const result = await api('/api/upload', {id: sid, name: file.name, data});
    $('upload-status').textContent = 'Uploaded ' + result.path;
    if (terminalState.selected?.id === sid) await loadFiles();
  } finally {
    input.disabled = false;
    input.value = '';
  }
}

export function bindFiles() {
  $('upload-file').onchange = protect(upload, 'upload-status');
  $('file-preview-close').onclick = closePreview;
}
