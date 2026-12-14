import { config } from './config.js';
import { HttpError } from './errors.js';
import {
  base64UrlDecode,
  base64UrlEncode,
  hmacBase64Url,
  randomHex,
  safeEqual,
} from './crypto.js';

const MAX_TOKEN_LENGTH = 2048;

export function issueSeed({ now = Date.now() } = {}) {
  const expiresAt = now + config.sessionTtlMs;
  const payload = {
    typ: 'seed',
    jti: randomHex(16),
    iat: now,
    exp: expiresAt,
  };
  const body = base64UrlEncode(JSON.stringify(payload));
  const signature = hmacBase64Url(config.hmacSecret, `v1.${body}`);
  return {
    token: `v1.${body}.${signature}`,
    jti: payload.jti,
    iat: now,
    exp: expiresAt,
  };
}

export function verifySeed(token, { now = Date.now() } = {}) {
  if (typeof token !== 'string' || token.length === 0 || token.length > MAX_TOKEN_LENGTH) {
    throw new HttpError(401, 'SEED_INVALID', 'Invalid session seed.');
  }
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1' || !parts[1] || !parts[2]) {
    throw new HttpError(401, 'SEED_INVALID', 'Invalid session seed.');
  }
  const expected = hmacBase64Url(config.hmacSecret, `v1.${parts[1]}`);
  if (!safeEqual(parts[2], expected)) {
    throw new HttpError(401, 'SEED_INVALID', 'Invalid session seed signature.');
  }
  let payload;
  try {
    payload = JSON.parse(base64UrlDecode(parts[1]));
  } catch {
    throw new HttpError(401, 'SEED_INVALID', 'Unreadable session seed.');
  }
  if (
    !payload
    || payload.typ !== 'seed'
    || typeof payload.jti !== 'string'
    || !Number.isFinite(payload.iat)
    || !Number.isFinite(payload.exp)
    || payload.exp <= payload.iat
  ) {
    throw new HttpError(401, 'SEED_INVALID', 'Invalid session seed payload.');
  }
  if (payload.exp <= now) {
    throw new HttpError(410, 'SEED_EXPIRED', 'Session seed expired.');
  }
  return payload;
}
