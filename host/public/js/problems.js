// Stable problem codes, as fixed friendly text. Most come from the host; the RELAY_ ones come
// from a relay close code, which is the only way a relay can say anything at all -- it carries
// sealed frames and writes none of its own. Nothing the agent printed and no raw host text is
// shown for a known code; unknown codes keep the host's own (already scrubbed) message. Session
// problems come from patterns the host matched in agent output.
import {signInGuide} from './agent-guide.js';

export const PROBLEMS = {
  AGENT_NOT_INSTALLED: 'This agent is not installed on this computer, or Aterus cannot find it. Install it, then try again.',
  WORKSPACE_MISSING: 'That folder no longer exists on this computer. Choose another folder.',
  WORKSPACE_OUTSIDE: 'That folder is not inside any of your workspaces. Choose a project, or add the folder under Workspaces on the computer.',
  WORKSPACE_UNKNOWN: 'That project is no longer on the computer\'s list. Choose another project.',
  WORKSPACE_BUSY: 'Sessions are still running in that folder. End them first, then remove it.',
  SESSION_LIMIT: 'Twelve sessions are running, the most Aterus allows. End one to start another.',
  AGENT_START_FAILED: 'The agent could not be started on this computer. Try again, or check the agent in a terminal on the computer.',
  NATIVE_SESSION_OPEN: 'That earlier session is already open in Aterus. Open it from the session list instead.',
  NATIVE_SESSION_ACTIVE: 'That earlier session is still open on the computer. Close it there first, then continue it here.',
  NATIVE_SESSION_BUSY: 'Another program on the computer is still writing to that earlier session. Close it there, then try again.',
  RELAY_BUSY: 'The relay is carrying as much as it will for this phone right now. It will reconnect on its own in a moment.',
  RELAY_FRAME_TOO_LARGE: 'Aterus tried to send the relay more at once than it accepts. The connection will rebuild itself; if this keeps happening, please report it.',
  RELAY_DAY_SPENT: 'This phone has used its share of the relay for today. It starts again at midnight UTC. Phone access over your own network still works in the meantime.',
  RELAY_SHARED_DAY_SPENT: 'The shared relay has used its allowance for today, across everyone using it. It starts again at midnight UTC. You can run a relay of your own from Settings to stop sharing the limit.',
};

const OPENCODE_CODER = 'OpenCode could not find its coder agent. Check OpenCode\'s provider and coder-model configuration on the computer. Claude Code sign-in does not configure OpenCode.';

// Agents that sign in inside a session say what to type there.
const IN_SESSION = {
  gemini: 'Type /auth in this session to choose how to sign in.',
  pi: 'Type /login in this session and choose a provider.',
};

// The text for an API error: fixed text for a known code, else the host's message.
export function problemText(error) {
  if (!error) return '';
  return Object.hasOwn(PROBLEMS, error.code) ? PROBLEMS[error.code] : error.message || '';
}

// What a session's problem notice shows: {text, action} or null for nothing.
// action is a sign-in session to start ({label, agent, kind}), or null.
export function sessionProblem(code, agent) {
  if (code === 'OPENCODE_CODER_MISSING') return {text: OPENCODE_CODER, action: null};
  if (code === 'NATIVE_SESSION_BUSY') return {text: PROBLEMS.NATIVE_SESSION_BUSY, action: null};
  if (code !== 'AGENT_SIGN_IN_REQUIRED') return null;
  const guide = signInGuide(agent.id, agent.name);
  if (guide.kind === 'login') {
    return {text: agent.name + ' needs you to sign in.', action: {label: 'Sign in to ' + agent.name, agent: agent.id, kind: 'login'}};
  }
  return {text: agent.name + ' needs you to sign in. ' + (IN_SESSION[agent.id] || 'Follow its sign-in prompts in this session.'), action: null};
}
