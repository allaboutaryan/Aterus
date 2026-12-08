// Project files for the open session: list, text preview, download and upload.
// The host enforces every file rule; this view only presents the results.
import {api} from '../api.js';
import {$, element, protect} from '../dom.js';
import {showTab, terminalState} from './terminal.js';

const UPLOAD_LIMIT = 4 * 1024 * 1024;
const fileUrl = (route, sid, path) => route + '?id=' + sid + '&path=' + encodeURIComponent(path);

function fileRow(sid, file) {
  const row = element('div', 'project-file');
  const preview = element('button', 'link-button', file.path + ' · ' + Math.ceil(file.size / 1024) + ' KB');
  preview.onclick = protect(async () => {
    const result = await api(fileUrl('/api/preview', sid, file.path));
    if (terminalState.selected?.id !== sid) return;
    $('file-preview').textContent = result.text + (result.truncated ? '\n[Preview truncated]' : '');
    $('file-preview').classList.remove('hidden');
  }, 'terminal-error');
  const download = element('a', '', 'Download');
  download.href = fileUrl('/api/file', sid, file.path);
  download.download = file.path.split('/').pop();
  row.append(preview, download);
  return row;
}

export async function loadFiles() {
  const sid = terminalState.selected.id;
  showTab('files');
  $('file-preview').classList.add('hidden');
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
}
