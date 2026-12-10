// Portable context in the Handoff dialog: build a redacted, budgeted aterus.context document from
// this session, let the agent add its reasons, edit the goal and next steps, then save it and
// start the next agent with it. Every value shown is plain text; nothing is rendered as HTML.
import {api} from '../api.js';
import {$, element, toast} from '../dom.js';
import {store} from '../store.js';

// The draft being previewed: {id, sid, doc, ask}. One at a time, kept while the page is open
// so "Ask this agent" can close the dialog and come back to it.
let draft = null;

const number = value => Number(value || 0).toLocaleString('en-US');

export const CONTEXT_STATUS = {
  waiting: 'Waiting for the agent to confirm it read the context…',
  loaded: 'Context loaded ✓',
  unconfirmed: 'Context not confirmed. Check the terminal.',
};

const SECTIONS = ['goal', 'state', 'decisions', 'files', 'commands', 'next'];

function chosenSections() {
  return SECTIONS.filter(name => $('context-section-' + name).checked);
}

function summary(doc) {
  const {tokens_estimate: tokens, limit, trimmed} = doc.budget;
  const {count, kinds} = doc.redactions;
  const parts = ['About ' + number(tokens) + ' of ' + number(limit) + ' tokens' + (tokens > limit ? ' (over the size you chose)' : '')];
  parts.push(count ? count + (count === 1 ? ' secret' : ' secrets') + ' removed (' + kinds.join(', ') + ')' : 'no secrets found');
  if (trimmed.length) parts.push('older items trimmed to fit');
  if (doc.provenance.agent_written.length) parts.push('reasons from the agent');
  return parts.join(' · ');
}

// keep: show the goal and next steps as the person last edited them (reopening the dialog).
function render(doc, keep = false) {
  draft.doc = doc;
  if (!keep) draft.edits = null;
  $('context-preview').hidden = false;
  $('context-summary').textContent = summary(doc);
  $('context-goal').value = draft.edits ? draft.edits.goal : doc.goal;
  $('context-next').value = draft.edits ? draft.edits.next : doc.next_steps.join('\n');
  $('context-json').textContent = JSON.stringify(doc, null, 2);
  $('context-inline').disabled = doc.budget.tokens_estimate > 4000;
  if ($('context-inline').disabled) $('context-inline').checked = false;
  $('handoff-optional').hidden = false;
}

function clear() {
  draft = null;
  $('context-preview').hidden = true;
  $('context-status').textContent = '';
  $('handoff-optional').hidden = true;
}

async function build(sid) {
  const sections = chosenSections();
  if (!sections.length) throw new Error('Choose at least one part to include.');
  $('context-build').disabled = true;
  try {
    const result = await api('/api/context/draft', {id: sid, sections, budget: Number($('context-budget').value)});
    draft = {id: result.draft, sid, ask: result.ask_prompt};
    render(result.context);
    $('context-status').textContent = 'Built. Check it below; you can edit the goal and next steps.';
  } finally {
    $('context-build').disabled = false;
  }
}

async function merge() {
  if (!draft) return;
  const result = await api('/api/context/merge', {draft: draft.id});
  render(result.context);
  $('context-status').textContent = 'Added what the agent wrote. Secrets in it were removed too.';
}

function savedItem(item, owner) {
  const row = element('li', 'context-item');
  const when = new Date(item.created * 1000).toLocaleString([], {dateStyle: 'medium', timeStyle: 'short'});
  row.append(element('span', '', when + ' · about ' + number(item.tokens) + ' tokens'));
  const link = element('a', 'context-download', 'Download');
  link.setAttribute('href', '/api/context/file?id=' + encodeURIComponent(item.id));
  link.setAttribute('download', 'aterus-context-' + item.id + '.json');
  row.append(link);
  if (owner) {
    const remove = element('button', 'link-button', 'Delete');
    remove.type = 'button';
    remove.onclick = async () => {
      try {
        await api('/api/context/delete', {id: item.id});
        await showSaved(draft?.sid || item.session);
      } catch (error) {
        $('context-status').textContent = error.message;
      }
    };
    row.append(remove);
  }
  return row;
}

async function showSaved(sid) {
  const {contexts} = await api('/api/context?id=' + encodeURIComponent(sid));
  $('context-saved').hidden = !contexts.length;
  $('context-list').replaceChildren(...contexts.map(item => savedItem({...item, session: sid}, !!store.state?.owner)));
}

// Opened with the Handoff dialog: a draft for this session is shown again, any other dropped.
export function openContext(sid) {
  if (draft && draft.sid !== sid) clear();
  if (draft) render(draft.doc, true);
  else clear();
  showSaved(sid).catch(() => { $('context-saved').hidden = true; });
}

// What /api/handoff needs for the draft: saved first (with the edits), or {} for no context.
// Saved once: if the handoff then fails, a retry uses the same saved context.
export async function contextForHandoff() {
  if (!draft) return {};
  if (!draft.saved) {
    const nextSteps = $('context-next').value.split('\n').map(line => line.trim()).filter(Boolean);
    draft.saved = (await api('/api/context/save', {draft: draft.id, goal: $('context-goal').value, next_steps: nextSteps})).id;
  }
  return {context_id: draft.saved, inline: $('context-inline').checked && !$('context-inline').disabled};
}

// The handoff started: the draft is done.
export function handoffDone() {
  if (draft) clear();
}

export function hasContext() {
  return !!draft;
}

// What to say once the target starts: where the file went, and the .gitignore suggestion.
export function handoffNotice(session) {
  if (!session.context_path) return 'Review the handoff prompt and send when the target agent is ready.';
  const ignore = session.gitignore_hint ? ' To keep it out of git, add aterus-context/ to your .gitignore.' : '';
  return 'Saved the context to ' + session.context_path + '. Review the prompt and send it.' + ignore;
}

export function renderContextStatus(state) {
  const text = CONTEXT_STATUS[state] || '';
  const box = $('session-context');
  if (box.textContent !== text) box.textContent = text;
  box.hidden = !text;
}

export function bindContext({sid, closeDialog}) {
  $('context-build').onclick = async () => {
    try { await build(sid()); } catch (error) { $('context-status').textContent = error.message; }
  };
  $('context-merge').onclick = async () => {
    try { await merge(); } catch (error) { $('context-status').textContent = error.message; }
  };
  $('context-clear').onclick = clear;
  $('context-ask').onclick = () => {
    if (!draft) return;
    // The agent writes its reasons to a file; the person sends this, then comes back.
    draft.edits = {goal: $('context-goal').value, next: $('context-next').value};
    closeDialog();
    $('terminal-input').value = draft.ask;
    toast('Send this to the agent. When it replies DONE, open Handoff again and choose Use what the agent wrote.');
  };
}
