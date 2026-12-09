// Agent sign-in guidance: the one source for the welcome page, New session and Help.
// Aterus never checks, reads, stores or sends agent credentials; Sign in only opens the
// agent's own sign-in in a terminal on this computer. The commands below are the ones the
// host runs for a sign-in session (agents.login_command), shown here so nothing is hidden.
import {element} from './dom.js';

export const CREDENTIALS_NOTE = 'Each agent keeps its own sign-in on this computer. Aterus never reads, stores or sends your agent credentials.';

const GUIDE = {
  kiro: {command: 'kiro-cli login'},
  claude: {command: 'claude auth login'},
  codex: {command: 'codex login'},
  opencode: {command: 'opencode auth login',
    extra: 'Older OpenCode versions have no login command: set up a provider inside OpenCode instead.'},
  gemini: {steps: 'Sign in opens a Gemini session. The first time, Gemini asks how to sign in: Google account, API key or Vertex AI. Type /auth there to change it later.'},
  pi: {steps: 'Sign in opens a Pi session. Type /login there and choose a provider.'},
};

// kind: the session type Sign in starts ('login' runs the command; 'chat' opens the agent).
export function signInGuide(id, name = id) {
  const entry = GUIDE[id];
  if (!entry) return {kind: 'chat', text: 'Sign in opens a ' + name + ' session. Follow its own sign-in prompts there.'};
  if (entry.command) {
    return {kind: 'login', command: entry.command,
      text: 'Sign in opens a terminal on this computer and runs ' + entry.command + '.' + (entry.extra ? ' ' + entry.extra : '')};
  }
  return {kind: 'chat', text: entry.steps};
}

// The guidance as text nodes, with the command set as code. Never markup.
export function guideNodes(guide) {
  if (!guide.command) return [guide.text];
  const [before, after] = guide.text.split(guide.command);
  return [before, element('code', '', guide.command), after];
}
