import { config } from '../config.js';
import { sql } from '../db.js';
import { HttpError } from '../errors.js';
import { json, readJsonObject } from '../http.js';
import { NAME_RE } from '../../shared/protocol.js';
import { createSession, getSession, bindSessionForm, updateSessionSignals, markSession } from '../session.js';
import { verifySeed } from '../seed.js';
import { resolveVisitor, ensureVisitor, getLock, lockVisitor } from '../visitor.js';
import { randomHex } from '../crypto.js';
import { enforceRateLimit } from '../limits.js';
import { inc } from '../metrics.js';
import { schedulePurge } from '../purge.js';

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

  const { sid, seed, form_id: formId } = body;

  if (!NAME_RE.test(formId || '')) {
    throw new HttpError(400, 'INVALID_FORM', 'Invalid form_id.');
  }

  const now = Date.now();
  let session = await getSession(sid);
  if (session && (Number(session.expires_at) <= now || session.status !== 'open')) {
    // An expired, solved or burned session cannot be reused. The visitor lock
    // is checked below before a replacement session is created.
    session = null;
  }

  const visitorKey = session ? session.visitor_key : resolved.visitorKey;
  enforceRateLimit('challenge', { visitorKey });
  await ensureVisitor({ ...resolved, visitorKey });

  const lockedUntil = await getLock(visitorKey, resolved.fingerprintKey);
  if (lockedUntil) {
    throw new HttpError(423, 'LOCKED', 'Too many attempts. Try again later.', {
      retry_after: Math.max(1, Math.ceil((lockedUntil - Date.now()) / 1000)),
      locked_until: lockedUntil,
    });
  }

  let seedPayload = null;
  if (seed != null) seedPayload = verifySeed(seed, { now });

  if (!session) {
    if (!seedPayload) {
      throw new HttpError(401, 'SEED_INVALID', 'A session seed is required.');
    }
    session = await createSession(visitorKey, body.signals || null, {
      now,
      expiresAt: seedPayload.exp,
    });
    inc('sessions_created');
  }

  let fresh = session;
  if (!fresh.form_id) {
    fresh = await bindSessionForm(fresh.id, formId);
  }
  if (!fresh) throw new HttpError(404, 'SESSION_UNKNOWN', 'Unknown session.');

  if (fresh.form_id !== formId) {
    // The session is already bound to another form. Give this form its own
    // session instead of forcing the client to make a separate call. The new
    // session never outlives the page seed.
    const expiresAt = seedPayload
      ? Math.min(now + config.sessionTtlMs, seedPayload.exp)
      : now + config.sessionTtlMs;
    fresh = await createSession(visitorKey, body.signals || null, { now, expiresAt });
    inc('sessions_created');
    fresh = await bindSessionForm(fresh.id, formId);
    if (!fresh) throw new HttpError(404, 'SESSION_UNKNOWN', 'Unknown session.');
  }

  const attempts = Number(fresh.attempts);
  if (attempts >= config.maxAttempts) {
    await markSession(fresh.id, 'burned');
    const until = await lockVisitor(visitorKey, resolved.fingerprintKey);
    inc('locks');
    throw new HttpError(423, 'LOCKED', 'Too many attempts. Try again later.', {
      retry_after: Math.max(1, Math.ceil((until - Date.now()) / 1000)),
      locked_until: until,
      attempts_left: 0,
    });
  }

  await updateSessionSignals(fresh.id, body.signals || null);

  const challengeId = randomHex(16);
  const challenge = randomHex(32);
  const difficulty = chooseDifficulty(body.signals);
  const expiresAt = Math.min(now + config.challengeTtlMs, Number(fresh.expires_at));

  await sql`INSERT INTO bepow_challenges (id, session_id, challenge, difficulty, expires_at, consumed_at, solver_token)
            VALUES (${challengeId}, ${fresh.id}, ${challenge}, ${difficulty}, ${expiresAt}, NULL, NULL)`;

  inc('challenges_issued');
  schedulePurge();

  const headers = resolved.setCookie ? { 'set-cookie': resolved.setCookie } : {};
  return json({
    challenge_id: challengeId,
    challenge,
    algorithm: 'sha256',
    difficulty,
    expires_in: Math.max(1, Math.ceil((expiresAt - now) / 1000)),
    attempts_left: Math.max(0, config.maxAttempts - attempts),
    session: {
      sid: fresh.id,
      iat: Number(fresh.created_at),
      exp: Number(fresh.expires_at),
      now,
    },
  }, 200, headers);
}
