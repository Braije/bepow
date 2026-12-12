export const STATE = Object.freeze({
  INVALID: 'invalid',
  IDLE: 'idle',
  CHECKING: 'checking',
  SUCCESS: 'success',
  ERROR: 'error',
  LOCKED: 'locked',
});

export const SOLVE_TIMEOUT_MS = 20000;
export const API_TIMEOUT_MS = 10000;
export const SUBMIT_TIMEOUT_MS = 20000;

export const DEFAULT_LABEL = 'Tick the box to validate this form';
export const DEFAULT_API = '/rest/bepow';
export const DEFAULT_WORKER = '/static/pow-worker.js';
export const DEFAULT_CSS = '/static/bepow.css';
