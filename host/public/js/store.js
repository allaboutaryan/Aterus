// Shared, in-memory application state. Nothing here is persisted.

export const store = {
  // Latest /api/state response: agents, sessions, workspace, owner, device, platform.
  state: null,
  // Session id → last seen state, used to announce sessions that stop running.
  lastStates: {},
  // Called with each new /api/state, for views that show something from it.
  stateHooks: [],
};

export const READINESS = {
  not_installed: 'Not installed',
  unverified: 'Sign-in unknown',
  probe_failed: 'Status check failed',
  access_blocked: 'Account access blocked',
  authentication_reported: 'Signed in · response unverified',
  login_required: 'Sign in required',
  provider_unverified: 'Provider access unverified',
  no_status_command: 'Sign-in not reported by this CLI',
};

// A missing agent is "Not installed", whatever an older readiness check said.
export const readinessText = agent => agent.installed === false ? READINESS.not_installed : READINESS[agent.readiness] || 'Sign-in unknown';

// Icon and tone for a readiness card; the words above always accompany them.
const READINESS_MARK = {
  not_installed: ['–', 'neutral'],
  authentication_reported: ['✓', 'ok'],
  login_required: ['!', 'warn'],
  probe_failed: ['!', 'warn'],
  access_blocked: ['✕', 'bad'],
  // The CLI offers no way to ask, so neither a tick nor a warning would be true.
  no_status_command: ['?', 'neutral'],
};
export const readinessMark = agent => READINESS_MARK[agent.readiness] || ['?', 'neutral'];

export const agentById = id => store.state?.agents.find(agent => agent.id === id);
