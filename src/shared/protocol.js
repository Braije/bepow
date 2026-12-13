export const API_BASE = '/rest/bepow';

export const NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const TICKET_FIELD_RE = /^bepow_[a-z0-9]{6,32}$/;

export const EVENTS = Object.freeze({
  SUCCESS: 'be:pow:success',
  ERROR: 'be:pow:error',
});

export const ERROR_CODES = Object.freeze({
  INVALID_NAME: 'INVALID_NAME',
  FORM_MISSING: 'FORM_MISSING',
  BOOT_MISSING: 'BOOT_MISSING',
  NETWORK: 'NETWORK',
  CHALLENGE_REFUSED: 'CHALLENGE_REFUSED',
  SOLVE_TIMEOUT: 'SOLVE_TIMEOUT',
  SOLVE_REJECTED: 'SOLVE_REJECTED',
  SESSION_EXPIRED: 'SESSION_EXPIRED',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  LOCKED: 'LOCKED',
  WORKER_ERROR: 'WORKER_ERROR',
});
