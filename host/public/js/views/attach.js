// Attach-existing dialog (owner only): live OpenCode servers or read-only Terminal views.
import {api} from '../api.js';
import {$, leaveSheetEntries, openSheet, option, protect} from '../dom.js';
import {showSession} from './terminal.js';
import {refresh} from './workspace.js';

let liveSource = null;
const isTerminalView = () => $('attach-kind').value === 'terminal-view';

const EXPLANATION = {
  'terminal-view': 'Optional macOS Terminal.app history view. Start the host with --external-terminal-view; owner and foreground-process checks apply. This view cannot send keys or stop the original process.',
  'opencode-live': 'A second frontend for the same running OpenCode server/session. No shell injection. Detach leaves the original session running.',
};

function resetSessions() {
  liveSource = null;
  $('attach-session').replaceChildren();
  $('attach-submit').disabled = true;
}

function openAttach() {
  resetSessions();
  $('attach-password').value = '';
  $('attach-status').textContent = 'Only sessions within the authorized workspace root are eligible.';
  openSheet($('attach-dialog'));
}

async function scanServers() {
  const result = await api('/api/external/candidates');
  $('attach-origins').replaceChildren(...result.origins.map(origin => option(origin, origin)));
  if (result.origins.length) $('attach-origin').value = result.origins[0];
  $('attach-status').textContent = result.origins.length + ' owned loopback servers found. If none appear, the original OpenCode may not expose a local server.';
}

async function discover() {
  $('attach-discover').disabled = true;
  $('attach-submit').disabled = true;
  try {
    const view = isTerminalView();
    const result = view
      ? await api('/api/external/terminals')
      : await api('/api/external/discover', {origin: $('attach-origin').value, password: $('attach-password').value, username: $('attach-username').value});
    $('attach-password').value = '';
    liveSource = result.source || null;
    const rows = view ? result.items : result.sessions;
    $('attach-session').replaceChildren(...rows.map(row => option((row.title || row.agent || row.id) + ' · ' + row.cwd, row.id)));
    $('attach-submit').disabled = !rows.length;
    $('attach-status').textContent = rows.length + ' eligible sessions found. '
      + (view ? 'Read-only; no terminal injection.' : 'Live attachment uses the same backend and native session, without resuming a separate conversation.');
  } finally {
    $('attach-discover').disabled = false;
  }
}

async function attach(event) {
  event.preventDefault();
  $('attach-submit').disabled = true;
  try {
    const session = isTerminalView()
      ? await api('/api/external/view', {reference: $('attach-session').value})
      : await api('/api/external/attach', {source: liveSource, native: $('attach-session').value});
    leaveSheetEntries();  // the session's own address goes on top of this sheet's entry
    $('attach-dialog').close();
    await refresh();
    await showSession(session);
  } finally {
    $('attach-submit').disabled = false;
  }
}

export function bindAttach() {
  $('attach-existing').onclick = openAttach;
  $('attach-close').onclick = () => {
    $('attach-password').value = '';
    $('attach-dialog').close();
  };
  $('attach-dialog').addEventListener('close', () => {
    $('attach-password').value = '';
    liveSource = null;
  });
  $('attach-kind').onchange = () => {
    $('attach-server-fields').classList.toggle('hidden', isTerminalView());
    $('attach-explanation').textContent = EXPLANATION[$('attach-kind').value];
    resetSessions();
  };
  $('attach-origins').onchange = () => {
    if ($('attach-origins').value) $('attach-origin').value = $('attach-origins').value;
  };
  $('attach-scan').onclick = protect(scanServers, 'attach-status');
  $('attach-discover').onclick = protect(discover, 'attach-status');
  $('attach-form').onsubmit = protect(attach, 'attach-status');
}
