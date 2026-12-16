// Agent sign-in guidance: the one source for the welcome page, New session and Help.
// Aterus never checks, reads, stores or sends agent credentials; Sign in only opens the
// agent's own sign-in in a terminal on this computer. The commands below are the ones the
// host runs for a sign-in session (agents.login_command), shown here so nothing is hidden.
import {element, setText} from './dom.js';

export const CREDENTIALS_NOTE = 'Each agent keeps its own sign-in on this computer. Aterus never reads, stores or sends your agent credentials.';

const GUIDE = {
  kiro: {command: 'kiro-cli login'},
  claude: {command: 'claude auth login'},
  codex: {command: 'codex login'},
  opencode: {command: 'opencode auth login',
    extra: 'Older OpenCode versions have no login command: set up a provider inside OpenCode instead.'},
  gemini: {steps: 'Sign in opens a Gemini session. The first time, Gemini asks how to sign in: Google account, API key or Vertex AI. Type /auth there to change it later.', noStatus: true},
  pi: {steps: 'Sign in opens a Pi session. Type /login there and choose a provider.', noStatus: true},
};

// Said about an agent whose CLI offers no way to ask whether you are signed in, so the card
// cannot show it. Checked 12 December 2026: Gemini CLI's authentication documentation
// (https://google-gemini.github.io/gemini-cli/docs/get-started/authentication.html) documents
// no status command, and Pi's `pi auth check`
// (https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/cli.md) needs
// `--provider <name>` and documents no list of valid providers, so there is nothing to ask.
// Aterus says so rather than guessing from an undocumented command.
export const NO_STATUS_NOTE = 'This CLI has no command that reports whether you are signed in, so Aterus cannot show it here.';

// A command the customer is asked to type, with a button that copies it so none of it has to be
// retyped by hand. The button only writes to the clipboard; nothing leaves this computer.
export function commandNode(command) {
  const wrap = element('span', 'command');
  const copy = element('button', 'copy-command', 'Copy');
  copy.type = 'button';
  copy.setAttribute('aria-label', 'Copy the command ' + command);
  // The button's own label is the sighted cue; this carries the same news to a screen reader.
  const said = element('span', 'visually-hidden');
  said.setAttribute('role', 'status');
  let reset = 0;
  copy.onclick = async () => {
    clearTimeout(reset);
    try {
      if (!globalThis.navigator?.clipboard?.writeText) throw new Error('no clipboard');
      await globalThis.navigator.clipboard.writeText(command);
      setText(copy, 'Copied');
      setText(said, 'Copied ' + command);
    } catch (_) {
      setText(copy, 'Copy');
      setText(said, 'Copying is not available here. Select the command and copy it.');
    }
    reset = setTimeout(() => { setText(copy, 'Copy'); setText(said, ''); }, 4000);
  };
  wrap.append(element('code', '', command), copy, said);
  return wrap;
}

// How to install each agent, from its official install documentation (checked on the date
// given). Only npm and Homebrew commands are printed; an agent whose only official install is a
// piped script (curl | bash) gets its official install page instead. The commands are plain
// text; the official page is a link, and an href is only ever one of the addresses in this
// table. The website and README show the same commands (tests/site.cjs checks them against it).
export const INSTALL = {
  claude: {commands: ['brew install --cask claude-code', 'npm install -g @anthropic-ai/claude-code'],
    page: 'https://code.claude.com/docs/en/setup', source: 'https://code.claude.com/docs/en/setup', checked: '2026-12-09'},
  codex: {commands: ['npm install -g @openai/codex', 'brew install --cask codex'],
    page: 'https://github.com/openai/codex', source: 'https://github.com/openai/codex', checked: '2026-12-09'},
  gemini: {commands: ['npm install -g @google/gemini-cli', 'brew install gemini-cli'],
    page: 'https://geminicli.com/docs/get-started/installation/', source: 'https://geminicli.com/docs/get-started/installation/', checked: '2026-12-09',
    note: 'Google stopped serving Gemini CLI to Google AI Pro and Ultra users, and to people using Gemini Code Assist for individuals free of charge, on 18 June 2026, and points them at Antigravity CLI. A Gemini Code Assist Standard or Enterprise licence is unaffected.',
    noteSource: 'https://developers.googleblog.com/an-important-update-transitioning-gemini-cli-to-antigravity-cli', noteChecked: '2026-12-16'},
  opencode: {commands: ['npm install -g @opencode/cli', 'brew install anomalyco/tap/opencode-v2'],
    page: 'https://opencode.ai/docs/', source: 'https://opencode.ai/docs/', checked: '2026-12-09',
    note: 'OpenCode 2 is not yet verified with Aterus. Its documentation does not list the options Aterus uses to resume sessions and choose a model, so those, and sending from the message box, may be unavailable. You can still type in its terminal, and opencode auth login is documented.',
    noteSource: 'https://opencode.ai/docs/cli/'},
  kiro: {commands: [],
    page: 'https://kiro.dev/docs/getting-started/installation/', source: 'https://kiro.dev/docs/getting-started/installation/', checked: '2026-12-16'},
  pi: {commands: ['npm install -g --ignore-scripts @earendil-works/pi-coding-agent'],
    page: 'https://github.com/earendil-works/pi', source: 'https://github.com/earendil-works/pi/blob/main/packages/coding-agent/README.md', checked: '2026-12-09'},
};

// The agent's own install page, as a link worth following. The address is only ever one
// recorded in INSTALL above, so nothing a customer or an agent could choose reaches an href.
// It opens in a new tab, leaving Aterus where it was; rel stops the new page from reaching
// back through window.opener or learning the address Aterus is served from.
export function pageLink(page) {
  const link = element('a', 'guide-link', page);
  link.setAttribute('href', page);
  link.setAttribute('target', '_blank');
  link.setAttribute('rel', 'noopener noreferrer');
  return link;
}

// What to show for an agent that is not installed: {text, commands, page, note, noteSource}.
// A note is a caveat from an official source, shown with that source.
export function installGuide(id, name = id) {
  const entry = INSTALL[id] || {commands: [], page: ''};
  return {text: name + ' is not installed on this computer.', commands: entry.commands, page: entry.page,
    note: entry.note || '', noteSource: entry.noteSource || ''};
}

// The install guidance as text nodes, with commands set as code. The page is plain text.
export function installNodes(guide) {
  const nodes = [guide.text];
  guide.commands.forEach((command, index) => {
    nodes.push(index ? ' or ' : ' Install it with ', commandNode(command));
  });
  if (guide.commands.length) nodes.push('.');
  if (guide.page) nodes.push(' Official install page: ', pageLink(guide.page));
  if (guide.note) nodes.push(' ' + guide.note + ' Source: ' + guide.noteSource);
  return nodes;
}

// kind: the session type Sign in starts ('login' runs the command; 'chat' opens the agent).
export function signInGuide(id, name = id) {
  const entry = GUIDE[id];
  if (!entry) return {kind: 'chat', text: 'Sign in opens a ' + name + ' session. Follow its own sign-in prompts there.'};
  if (entry.command) {
    return {kind: 'login', command: entry.command,
      text: 'Sign in opens a terminal on this computer and runs ' + entry.command + '.' + (entry.extra ? ' ' + entry.extra : '')};
  }
  return {kind: 'chat', text: entry.steps + (entry.noStatus ? ' ' + NO_STATUS_NOTE : '')};
}

// The guidance as text nodes, with the command set as code. Never markup.
export function guideNodes(guide) {
  if (!guide.command) return [guide.text];
  const [before, after] = guide.text.split(guide.command);
  return [before, commandNode(guide.command), after];
}

// ---- File references from + File. The default is a plain relative path, which every agent
// understands and which sends nothing until the agent opens it. Some agents read an @ mention
// into the conversation at once; that is a per-agent choice in Settings, offered only where the
// agent's own documentation or source shows the form (research rows F1-02 to F1-04).
export const MENTION_AGENTS = [
  {id: 'claude', name: 'Claude Code'},
  {id: 'gemini', name: 'Gemini CLI'},
  {id: 'kiro', name: 'Kiro'},
];

// A path with white space is quoted; a name with a double quote takes single quotes, and one
// with both kinds is left as it is.
function plainPath(path) {
  if (!/\s/.test(path)) return path;
  if (!path.includes('"')) return '"' + path + '"';
  return path.includes("'") ? path : "'" + path + "'";
}

// The @ forms below are documented only for ordinary names: letters, digits, . _ - and /
// (plus a plain space where the agent documents how to write it). Anything else stays a plain
// path, which every agent understands.
const ORDINARY = /^[\w./-]+$/;
const MENTION = {
  // Quoting a path with spaces is not documented for Claude Code, so such a path stays plain.
  claude: path => (ORDINARY.test(path) ? '@' + path : null),
  gemini: path => (ORDINARY.test(path.replace(/ /g, '')) ? '@' + path.replace(/ /g, '\\ ') : null),
  // "./" makes Kiro read a file, not a saved prompt with the same name.
  kiro: path => (!ORDINARY.test(path.replace(/ /g, '')) ? null : / /.test(path) ? '@"./' + path + '"' : '@./' + path),
};

// The text to put in the message box, always with a space after it, so the agent's own
// suggestion menu closes before Enter.
// A folder is always a plain path: an @ mention of a folder makes some agents read every file
// in it, including names + File never shows (keys and the like).
export function formatReference(agent, path, kind, mention) {
  const target = kind === 'dir' ? path + '/' : path;
  const format = mention && kind !== 'dir' && MENTION[agent];
  return ((format && format(target)) || plainPath(target)) + ' ';
}
