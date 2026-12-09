// Shared, in-memory application state. Nothing here is persisted.

export const store = {
  // Latest /api/state response: agents, sessions, workspace, owner, device, platform.
  state: null,
  // Session id → last seen state, used to announce sessions that stop running.
  lastStates: {},
};

export const READINESS = {
  not_installed: 'Not installed',
  unverified: 'Authentication unknown',
  probe_failed: 'Status check failed',
  access_blocked: 'Account access blocked',
  authentication_reported: 'Signed in · response unverified',
  login_required: 'Sign in required',
  provider_unverified: 'Provider access unverified',
};

export const readinessText = agent => READINESS[agent.readiness] || 'Authentication unknown';

// Icon and tone for a readiness card; the words above always accompany them.
const READINESS_MARK = {
  not_installed: ['–', 'neutral'],
  authentication_reported: ['✓', 'ok'],
  login_required: ['!', 'warn'],
  probe_failed: ['!', 'warn'],
  access_blocked: ['✕', 'bad'],
};
export const readinessMark = agent => READINESS_MARK[agent.readiness] || ['?', 'neutral'];

export const agentById = id => store.state?.agents.find(agent => agent.id === id);
