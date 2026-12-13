import { json, readJsonObject } from '../http.js';
import { HttpError } from '../errors.js';
import { resolveVisitor, ensureVisitor, getLock } from '../visitor.js';
import { createSession, makeBoot } from '../session.js';
import { enforceRateLimit } from '../limits.js';
import { inc } from '../metrics.js';
import { schedulePurge } from '../purge.js';

export async function handleSession(request, server) {
  const visitor = resolveVisitor(request, server);
  enforceRateLimit('session', { visitorKey: visitor.visitorKey, ipHash: visitor.ipHash });

  const body = await readJsonObject(request);
  const signals = body.signals && typeof body.signals === 'object' ? body.signals : null;
  visitor.signals = signals;

  await ensureVisitor(visitor);

  const lockedUntil = await getLock(visitor.visitorKey, visitor.fingerprintKey);
  if (lockedUntil) {
    throw new HttpError(423, 'LOCKED', 'Too many attempts. Try again later.', {
      retry_after: Math.max(1, Math.ceil((lockedUntil - Date.now()) / 1000)),
      locked_until: lockedUntil,
    });
  }

  const session = await createSession(visitor.visitorKey, signals);
  inc('sessions_created');
  schedulePurge();

  const boot = makeBoot(session, null);
  return json(boot, 200, visitor.setCookie ? { 'set-cookie': visitor.setCookie } : {});
}
