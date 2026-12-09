// Session status chips: an icon and a word for every state, so colour is never the only signal.
import {element} from './dom.js';

export const STATES = {
  running: {icon: '●', label: 'Running', tone: 'ok'},
  viewing: {icon: '◉', label: 'Viewing', tone: 'ok'},
  stopping: {icon: '◌', label: 'Stopping', tone: 'neutral'},
  stopped: {icon: '■', label: 'Stopped', tone: 'neutral'},
  exited: {icon: '✓', label: 'Finished', tone: 'neutral'},
  failed: {icon: '✕', label: 'Failed', tone: 'bad'},
  interrupted: {icon: '!', label: 'Interrupted', tone: 'warn'},
  detached: {icon: '⇥', label: 'Detached', tone: 'neutral'},
};
const UNKNOWN = {icon: '•', label: 'Unknown', tone: 'neutral'};

export function statusChip(state) {
  const info = Object.hasOwn(STATES, state) ? STATES[state] : UNKNOWN;
  const icon = element('span', 'status-icon', info.icon);
  icon.setAttribute('aria-hidden', 'true');
  const chip = element('span', 'status ' + info.tone);
  chip.append(icon, element('span', 'status-label', info.label));
  return chip;
}
