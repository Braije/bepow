import { config } from '../config.js';
import { sql } from '../db.js';
import { HttpError } from '../errors.js';
import { json, readJsonObject } from '../http.js';
import { NAME_RE } from '../../shared/protocol.js';
import { getSession, bindSessionForm, updateSessionSignals, markSession } from '../session.js';
import { resolveVisitor, ensureVisitor, getLock, lockVisitor } from '../visitor.js';
import { randomHex } from '../crypto.js';
import { enforceRateLimit } from '../limits.js';
import { inc } from '../metrics.js';

function chooseDifficulty(signals) {
  let difficulty = config.difficulty;
  const cores = Number(signals?.hardwareConcurrency || 8);
  if (signals?.touch === true || cores <= 4) difficulty = Math.max(3, difficulty - 1);
  return difficulty;
}

export async function handleChallenge(request, server) {
  const body = await readJsonObject(request);
  const resolved = resolveVisitor(request, server, body.signals || null);
  enforceRateLimit('challenge', { ipHash: resolved.ipHash });

  const { sid, form_id: formId } = body;

  if (!NAME_RE.test(formId || '')) {
    throw new HttpError(400, 'INVALID_FORM', 'Invalid form_id.');
  }

  const session = await getSession(sid);
  if (!session) throw new HttpError(404, 'SESSION_UNKNOWN', 'Session inconnue.');
  enforceRateLimit('challenge', { visitorKey: session.visitor_key });

  const now = Date.now();
  if (Number(session.expires_at) <= now) {
    throw new HttpError(410, 'SESSION_EXPIRED', 'Session expired.');
  }
  if (session.status !== 'open') {
    throw new HttpError(409, session.status === 'solved' ? 'SESSION_SOLVED' : 'SESSION_CLOSED', 'Session closed.');
  }

  await ensureVisitor({ ...resolved, visitorKey: session.visitor_key });

  const lockedUntil = await getLock(session.visitor_key, resolved.fingerprintKey);
  if (lockedUntil) {
    throw new HttpError(423, 'LOCKED', 'Too many attempts. Try again later.', {
      retry_after: Math.max(1, Math.ceil((lockedUntil - Date.now()) / 1000)),
      locked_until: lockedUntil,
    });
  }

  let fresh = session;
  if (!session.form_id) {
    fresh = await bindSessionForm(session.id, formId);
  }
  if (!fresh) throw new HttpError(404, 'SESSION_UNKNOWN', 'Session inconnue.');
  if (fresh.form_id !== formId) {
    throw new HttpError(409, 'SESSION_CLAIMED', 'Session already bound to another form.');
  }

  const attempts = Number(fresh.attempts);
  if (attempts >= config.maxAttempts) {
    await markSession(session.id, 'burned');
    const until = await lockVisitor(session.visitor_key, resolved.fingerprintKey);
    inc('locks');
    throw new HttpError(423, 'LOCKED', 'Too many attempts. Try again later.', {
      retry_after: Math.max(1, Math.ceil((until - Date.now()) / 1000)),
      locked_until: until,
      attempts_left: 0,
    });
  }

  await updateSessionSignals(session.id, body.signals || null);

  const challengeId = randomHex(16);
  const challenge = randomHex(32);
  const difficulty = chooseDifficulty(body.signals);
  const expiresAt = Math.min(now + config.challengeTtlMs, Number(session.expires_at));

  await sql`INSERT INTO bepow_challenges (id, session_id, challenge, difficulty, expires_at, consumed_at, solver_token)
            VALUES (${challengeId}, ${session.id}, ${challenge}, ${difficulty}, ${expiresAt}, NULL, NULL)`;

  inc('challenges_issued');

  return json({
    challenge_id: challengeId,
    challenge,
    algorithm: 'sha256',
    difficulty,
    expires_in: Math.max(1, Math.ceil((expiresAt - now) / 1000)),
    attempts_left: Math.max(0, config.maxAttempts - attempts),
  });
}
