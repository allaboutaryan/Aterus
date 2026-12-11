// The terminal key bar, as data. Two rows of at most six keys are always on screen; "⋯" opens a
// sheet with the rest. Every key is sent through the normal input route, like typed text.
// A key's spoken name contains its visible text; symbols get words ("Up arrow").
const key = (label, send, name = label) => Object.freeze({label, send, name});

const ESC = key('Esc', '\x1b');
const TAB = key('Tab', '\t');
const BACKTAB = key('⇧Tab', '\x1b[Z', 'Shift Tab');  // agent CLIs switch modes with Shift+Tab
const UP = key('↑', '\x1b[A', 'Up arrow');
const DOWN = key('↓', '\x1b[B', 'Down arrow');
const ENTER = key('Enter', '\r');
const CTRL_C = key('Ctrl+C', '\x03');
const LEFT = key('←', '\x1b[D', 'Left arrow');
const RIGHT = key('→', '\x1b[C', 'Right arrow');
const YES = key('y', 'y', 'y, yes');
const NO = key('n', 'n', 'n, no');
const MORE = Object.freeze({label: '⋯', name: 'More keys', action: 'more'});

const MORE_KEYS = [
  key('1 ↵', '1\r', '1 then Enter'), key('2 ↵', '2\r', '2 then Enter'), key('3 ↵', '3\r', '3 then Enter'),
  key('Ctrl+D', '\x04'), key('Ctrl+Z', '\x1a'),
  key('PgUp', '\x1b[5~'), key('PgDn', '\x1b[6~'), key('/', '/', 'Slash'),
];

// Older OpenCode builds (the Go terminal UI) use their own control keys.
const OPENCODE_LEGACY = [
  key('Submit Ctrl+S', '\x13'), key('Models Ctrl+O', '\x0f'),
  key('Sessions Ctrl+A', '\x01'), key('Cancel Ctrl+X', '\x18'),
];

// The keys for one agent: {bar: [row, row], more: [...]}.
// ---- The answer bar: an agent's own choices for a question Aterus can name, as big buttons.
// A choice is listed only where the agent's own source proves its key at a pinned commit, and
// the host sends only the question's id, never its text. Anything else keeps the key bar.
//
// Codex, approval_overlay.rs at 0f2f1d2c848b00d98373915bbeed986f4df56438, with
// RuntimeKeymap::defaults(): its own tests show that `y` approves (shortcut_triggers_selection),
// `a` approves for the session (permissions_session_shortcut_submits_session_scope) and `d`
// declines (deny_shortcut_submits_denied_exec_decision). A shortcut applies at once, with no
// Enter. The edits prompt (patch_options) has no decline key of its own, so that question gets
// two buttons and the key bar keeps the rest.
// A choice's spoken name always contains its visible words, so "tap Yes" works by voice.
const ANSWERS = {
  'codex-command': [
    {id: 'yes', label: 'Yes', send: 'y', name: 'Yes, run it'},
    {id: 'session', label: "Yes, don't ask again", send: 'a', name: "Yes, don't ask again in this session"},
    {id: 'no', label: 'No', send: 'd', name: 'No, continue without running it'},
  ],
  'codex-permissions': [
    {id: 'yes', label: 'Yes', send: 'y', name: 'Yes, grant these permissions for this turn'},
    {id: 'session', label: 'Yes, this session', send: 'a', name: 'Yes, this session, grant these permissions'},
    {id: 'no', label: 'No', send: 'd', name: 'No, continue without permissions'},
  ],
  'codex-edits': [
    {id: 'yes', label: 'Yes', send: 'y', name: 'Yes, make the edits'},
    {id: 'session', label: "Yes, don't ask again", send: 'a', name: "Yes, don't ask again for these files"},
  ],
};

// The choices for a question id; an unknown or unnamed question has none.
export function answerOptions(question) {
  return (ANSWERS[question] || []).map(option => Object.freeze({...option}));
}

export function keyLayout(agent, controls = {}) {
  const more = [...MORE_KEYS];
  if (agent === 'opencode' && controls.variant === 'legacy-go') more.push(...OPENCODE_LEGACY);
  return {
    bar: [[ESC, TAB, BACKTAB, UP, DOWN, ENTER], [CTRL_C, LEFT, RIGHT, YES, NO, MORE]],
    more,
  };
}
