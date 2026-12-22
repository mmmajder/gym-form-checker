import type { SessionState } from '@asc/contracts';

/** Allowed session transitions. Explicit; anything else throws. */
export const SESSION_TRANSITIONS: Record<SessionState, readonly SessionState[]> = {
  IDLE: ['CALIBRATING', 'ERROR'],
  CALIBRATING: ['READY', 'ERROR', 'CANCELLED', 'IDLE'],
  READY: ['ARMED', 'CALIBRATING', 'CANCELLED', 'INTERRUPTED', 'ERROR'],
  ARMED: ['ACTIVE', 'READY', 'CANCELLED', 'INTERRUPTED', 'ERROR'],
  ACTIVE: ['REVIEW', 'END_PENDING', 'INTERRUPTED', 'CANCELLED', 'ERROR'],
  END_PENDING: ['ACTIVE', 'REVIEW', 'INTERRUPTED', 'CANCELLED'],
  REVIEW: ['COMPLETE', 'REST', 'CANCELLED'],
  REST: ['READY', 'COMPLETE', 'CANCELLED'],
  COMPLETE: ['IDLE', 'CALIBRATING'],
  CANCELLED: ['IDLE', 'CALIBRATING'],
  INTERRUPTED: ['REVIEW', 'ACTIVE', 'CANCELLED', 'IDLE'],
  ERROR: ['IDLE', 'CALIBRATING'],
};

export function canTransition(from: SessionState, to: SessionState): boolean {
  return from === to || SESSION_TRANSITIONS[from].includes(to);
}

export function assertTransition(from: SessionState, to: SessionState): void {
  if (!canTransition(from, to)) {
    throw new Error(`Invalid session transition ${from} -> ${to}`);
  }
}
