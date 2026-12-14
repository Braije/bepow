import { config } from './config.js';
import { sql } from './db.js';
import { randomHex } from './crypto.js';
import { issueSeed } from './seed.js';

const SESSION_ID_RE = /^[a-f0-9]{32}$/;

export function makeBoot(lockedUntil = null) {
  const now = Date.now();
  return {
    now,
    assets: config.assets,
    lockedUntil: lockedUntil ? Number(lockedUntil) : null,
    seed: issueSeed({ now }),
  };
}

export async function createSession(
  visitorKey,
  signals,
  { now = Date.now(), expiresAt = now + config.sessionTtlMs } = {},
) {
  const ttlEnd = now + config.sessionTtlMs;
  const requested = Number(expiresAt);
  const exp = Number.isFinite(requested) ? Math.min(requested, ttlEnd) : ttlEnd;
  const id = randomHex(16);
  await sql`INSERT INTO bepow_sessions (id, form_id, visitor_key, expires_at, attempts, status, signals, created_at)
            VALUES (${id}, NULL, ${visitorKey}, ${exp}, 0, 'open', ${signals ? JSON.stringify(signals) : null}, ${now})`;
  return {
    id,
    form_id: null,
    visitor_key: visitorKey,
    expires_at: exp,
    attempts: 0,
    status: 'open',
    signals: null,
    created_at: now,
  };
}

export async function getSession(id) {
  if (typeof id !== 'string' || !SESSION_ID_RE.test(id)) return null;
  const rows = await sql`SELECT * FROM bepow_sessions WHERE id = ${id} LIMIT 1`;
  return rows[0] || null;
}

export async function updateSessionSignals(id, signals) {
  if (!signals) return;
  await sql`UPDATE bepow_sessions SET signals = ${JSON.stringify(signals)} WHERE id = ${id}`;
}

export async function bindSessionForm(id, formId) {
  await sql`UPDATE bepow_sessions SET form_id = ${formId} WHERE id = ${id} AND form_id IS NULL`;
  return getSession(id);
}

export async function incrementAttempts(id) {
  await sql`UPDATE bepow_sessions SET attempts = attempts + 1 WHERE id = ${id}`;
  const rows = await sql`SELECT attempts FROM bepow_sessions WHERE id = ${id} LIMIT 1`;
  return rows.length ? Number(rows[0].attempts) : config.maxAttempts;
}

export async function markSession(id, status) {
  await sql`UPDATE bepow_sessions SET status = ${status} WHERE id = ${id} AND status = 'open'`;
}

export async function consumeChallenge(challengeId) {
  const now = Date.now();
  const token = randomHex(16);
  await sql`UPDATE bepow_challenges
            SET consumed_at = ${now}, solver_token = ${token}
            WHERE id = ${challengeId} AND consumed_at IS NULL`;
  const rows = await sql`SELECT solver_token FROM bepow_challenges WHERE id = ${challengeId} LIMIT 1`;
  return Boolean(rows.length && rows[0].solver_token === token);
}

export async function deleteChallenge(id) {
  if (typeof id !== 'string' || !SESSION_ID_RE.test(id)) return;
  await sql`DELETE FROM bepow_challenges WHERE id = ${id}`;
}

export async function deleteSession(id) {
  if (typeof id !== 'string' || !SESSION_ID_RE.test(id)) return;
  await sql`DELETE FROM bepow_sessions WHERE id = ${id}`;
}
