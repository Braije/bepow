import { config } from '../config.js';
import { sql } from '../db.js';
import { HttpError } from '../errors.js';
import { json, readJsonObject } from '../http.js';
import {
  getSession,
  incrementAttempts,
  markSession,
  consumeChallenge,
  deleteChallenge,
  deleteSession,
} from '../session.js';
import { getLock, lockVisitor, resolveVisitor } from '../visitor.js';
import { issueTicket } from '../ticket.js';
import { sha256Hex } from '../crypto.js';
import { enforceRateLimit } from '../limits.js';
import { inc } from '../metrics.js';

async function failSolve(session, fingerprintKey, attempts, code, message) {
  inc('solves_failed');
  if (attempts >= config.maxAttempts) {
    await markSession(session.id, 'burned');
    const until = await lockVisitor(session.visitor_key, fingerprintKey);
    inc('locks');
    throw new HttpError(423, 'LOCKED', 'Too many attempts. Try again later.', {
      retry_after: Math.max(1, Math.ceil((until - Date.now()) / 1000)),
      locked_until: until,
      attempts_left: 0,
      error: { code: 'LOCKED', message: 'Too many attempts.' },
    });
  }
  return json({
    error: { code, message },
    attempts_left: Math.max(0, config.maxAttempts - attempts),
  }, 422);
}

export async function handleSolve(request, server) {
  const body = await readJsonObject(request);
  const visitor = resolveVisitor(request, server);
  enforceRateLimit('solve', { ipHash: visitor.ipHash });

  const { sid, challenge_id: challengeId, nonce } = body;

  const session = await getSession(sid);
  if (!session) throw new HttpError(404, 'SESSION_UNKNOWN', 'Unknown session.');
  enforceRateLimit('solve', { visitorKey: session.visitor_key });

  const now = Date.now();
  if (Number(session.expires_at) <= now) {
    throw new HttpError(410, 'SESSION_EXPIRED', 'Session expired.');
  }
  if (session.status !== 'open') {
    throw new HttpError(409, session.status === 'solved' ? 'SESSION_SOLVED' : 'SESSION_CLOSED', 'Session closed.');
  }

  const lockedUntil = await getLock(session.visitor_key, visitor.fingerprintKey);
  if (lockedUntil) {
    throw new HttpError(423, 'LOCKED', 'Too many attempts. Try again later.', {
      retry_after: Math.max(1, Math.ceil((lockedUntil - Date.now()) / 1000)),
      locked_until: lockedUntil,
    });
  }

  if (!session.form_id) {
    throw new HttpError(409, 'SESSION_UNBOUND', 'Session is not bound to a form.');
  }
  if (!Number.isSafeInteger(nonce) || nonce < 0) {
    throw new HttpError(400, 'NONCE_INVALID', 'Invalid nonce.');
  }

  const rows = await sql`SELECT * FROM bepow_challenges
                         WHERE id = ${challengeId} AND session_id = ${sid}
                         LIMIT 1`;
  const challenge = rows[0];
  if (!challenge) throw new HttpError(404, 'CHALLENGE_UNKNOWN', 'Unknown challenge.');

  if (challenge.consumed_at != null || Number(challenge.expires_at) <= now) {
    await consumeChallenge(challengeId);
    await deleteChallenge(challengeId);
    const attempts = await incrementAttempts(sid);
    const code = challenge.consumed_at != null ? 'CHALLENGE_CONSUMED' : 'CHALLENGE_EXPIRED';
    return failSolve(session, visitor.fingerprintKey, attempts, code, 'Challenge expired or already used.');
  }

  const digest = sha256Hex(`${challenge.challenge}:${String(nonce)}`);
  const requiredPrefix = '0'.repeat(Number(challenge.difficulty));

  if (!digest.startsWith(requiredPrefix)) {
    await consumeChallenge(challengeId);
    await deleteChallenge(challengeId);
    const attempts = await incrementAttempts(sid);
    return failSolve(session, visitor.fingerprintKey, attempts, 'SOLVE_INVALID', 'Invalid proof of work.');
  }

  const won = await consumeChallenge(challengeId);
  if (!won) {
    throw new HttpError(409, 'CHALLENGE_CONSUMED', 'Challenge already solved.');
  }

  const ticket = issueTicket({
    sessionId: sid,
    formId: session.form_id,
    challengeId,
  });

  await sql`INSERT INTO bepow_tickets
            (jti, session_id, form_id, challenge_id, payload_hash, consume_token, expires_at, consumed_at, created_at)
            VALUES (${ticket.payload.jti}, ${sid}, ${session.form_id}, ${challengeId},
                    NULL, NULL, ${ticket.expiresAt}, NULL, ${ticket.payload.iat})`;

  await markSession(sid, 'solved');
  await deleteChallenge(challengeId);
  await deleteSession(sid);

  inc('solves_ok');

  return json({
    field: {
      name: `bepow_${challengeId.slice(0, 10)}`,
      value: ticket.token,
    },
    expires_at: ticket.expiresAt,
    expires_in: Math.max(1, Math.ceil((ticket.expiresAt - Date.now()) / 1000)),
  });
}
