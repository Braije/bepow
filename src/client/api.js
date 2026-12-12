import { ERROR_CODES } from '../shared/protocol.js';
import { API_TIMEOUT_MS } from './constants.js';

export class ApiError extends Error {
  constructor(code, message, status, data = {}) {
    super(message || code);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.data = data;
    this.attemptsLeft = typeof data.attempts_left === 'number' ? data.attempts_left : null;
    this.retryAfter = typeof data.retry_after === 'number' ? data.retry_after : null;
    const lockedUntil = Number(data.locked_until);
    this.lockedUntil = Number.isFinite(lockedUntil) && lockedUntil > 0 ? lockedUntil : null;
  }
}

function joinPath(base, path) {
  return `${String(base || '').replace(/\/+$/, '')}${path}`;
}

async function postJSON(base, path, body, { timeoutMs = API_TIMEOUT_MS, signal } = {}) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    const response = await fetch(joinPath(base, path), {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    let data = {};
    const text = await response.text();
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = {};
      }
    }

    if (!response.ok) {
      const code = data?.error?.code || `HTTP_${response.status}`;
      const message = data?.error?.message || `HTTP error ${response.status}.`;
      throw new ApiError(code, message, response.status, data || {});
    }

    return data;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (signal?.aborted) throw error;
    if (timedOut) throw new ApiError(ERROR_CODES.NETWORK, 'Network timeout.', 0, {});
    throw new ApiError(ERROR_CODES.NETWORK, 'Network error.', 0, {});
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

export function requestChallenge(api, sid, formId, signals, options) {
  return postJSON(api, '/challenge', { sid, form_id: formId, signals }, options);
}

export function submitSolution(api, sid, challengeId, nonce, durationMs, options) {
  return postJSON(api, '/solve', {
    sid,
    challenge_id: challengeId,
    nonce,
    duration_ms: durationMs,
  }, options);
}

export function refreshSession(api, sid, signals, options) {
  return postJSON(api, '/session', { sid, signals }, options);
}

export function checkTicket(api, ticket, formId, payloadHash, options) {
  return postJSON(api, '/check', {
    ticket,
    form_id: formId,
    payload_hash: payloadHash || null,
  }, options);
}

export function redeemTicket(api, ticket, payloadHash, options) {
  return postJSON(api, '/redeem', {
    ticket,
    payload_hash: payloadHash || null,
  }, options);
}
