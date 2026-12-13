import { config } from './config.js';
import { sql } from './db.js';
import { HttpError } from './errors.js';
import {
  base64UrlDecode,
  base64UrlEncode,
  hmacBase64Url,
  randomHex,
  safeEqual,
} from './crypto.js';

const MAX_TOKEN_LENGTH = 2048;

export function issueTicket({ sessionId, formId, challengeId }) {
  const now = Date.now();
  const expiresAt = now + config.tokenTtlMs;
  const payload = {
    jti: randomHex(16),
    sid: sessionId,
    fid: formId,
    cid: challengeId,
    iat: now,
    exp: expiresAt,
  };
  const body = base64UrlEncode(JSON.stringify(payload));
  const signature = hmacBase64Url(config.hmacSecret, `v1.${body}`);
  return { token: `v1.${body}.${signature}`, payload, expiresAt };
}

export function decodeTicket(token, { now = Date.now() } = {}) {
  if (typeof token !== 'string' || token.length === 0 || token.length > MAX_TOKEN_LENGTH) {
    throw new HttpError(401, 'TICKET_INVALID', 'Invalid token.');
  }
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1' || !parts[1] || !parts[2]) {
    throw new HttpError(401, 'TICKET_INVALID', 'Invalid token.');
  }
  const expected = hmacBase64Url(config.hmacSecret, `v1.${parts[1]}`);
  if (!safeEqual(parts[2], expected)) {
    throw new HttpError(401, 'TICKET_INVALID', 'Invalid token signature.');
  }
  let payload;
  try {
    payload = JSON.parse(base64UrlDecode(parts[1]));
  } catch {
    throw new HttpError(401, 'TICKET_INVALID', 'Unreadable token.');
  }
  if (
    !payload
    || typeof payload.jti !== 'string'
    || typeof payload.sid !== 'string'
    || typeof payload.fid !== 'string'
    || typeof payload.exp !== 'number'
    || !Number.isFinite(payload.exp)
  ) {
    throw new HttpError(401, 'TICKET_INVALID', 'Invalid token payload.');
  }
  if (payload.exp <= now) throw new HttpError(410, 'TICKET_EXPIRED', 'Token expired.');
  return payload;
}

export async function verifyTicket(token, { formId = null, payloadHash = null } = {}) {
  const now = Date.now();
  const payload = decodeTicket(token, { now });
  if (formId && payload.fid !== formId) {
    throw new HttpError(409, 'TICKET_FORM_MISMATCH', 'Form mismatch.');
  }
  const rows = await sql`SELECT * FROM bepow_tickets WHERE jti = ${payload.jti} LIMIT 1`;
  const row = rows[0];
  if (!row) throw new HttpError(404, 'TICKET_UNKNOWN', 'Unknown token.');
  if (row.session_id !== payload.sid) {
    throw new HttpError(409, 'TICKET_SESSION_MISMATCH', 'Session mismatch.');
  }
  if (row.form_id !== payload.fid) {
    throw new HttpError(409, 'TICKET_FORM_MISMATCH', 'Form mismatch.');
  }
  if (Number(row.expires_at) <= now) {
    throw new HttpError(410, 'TICKET_EXPIRED', 'Token expired.');
  }
  if (row.consumed_at != null) {
    throw new HttpError(409, 'TICKET_CONSUMED', 'Token already used.');
  }
  if (payloadHash && row.payload_hash && row.payload_hash !== payloadHash) {
    throw new HttpError(409, 'PAYLOAD_MISMATCH', 'The token does not match this payload.');
  }
  return { payload, row };
}

export async function redeemTicket(token, payloadHash = null) {
  const { payload } = await verifyTicket(token, { payloadHash });
  const now = Date.now();
  const consumeToken = randomHex(16);
  await sql`UPDATE bepow_tickets
            SET consumed_at = ${now},
                consume_token = ${consumeToken},
                payload_hash = COALESCE(payload_hash, ${payloadHash})
            WHERE jti = ${payload.jti} AND consumed_at IS NULL`;
  const rows = await sql`SELECT consume_token, payload_hash FROM bepow_tickets WHERE jti = ${payload.jti} LIMIT 1`;
  const after = rows[0];
  if (!after || after.consume_token !== consumeToken) {
    throw new HttpError(409, 'TICKET_REPLAY', 'Token already used.');
  }
  if (payloadHash && after.payload_hash !== payloadHash) {
    throw new HttpError(409, 'PAYLOAD_MISMATCH', 'The token does not match this payload.');
  }
  return { payload, consumedAt: now };
}
