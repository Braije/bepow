import { json, readJson } from '../http.js';
import { HttpError } from '../errors.js';
import { resolveVisitor, ensureVisitor, getLock } from '../visitor.js';
import { createSession, makeBoot } from '../session.js';

export async function handleSession(request, server) {
  const body = await readJson(request);
  const visitor = resolveVisitor(request, server, body.signals || null);
  await ensureVisitor(visitor);

  const lockedUntil = await getLock(visitor.visitorKey, visitor.fingerprintKey);
  if (lockedUntil) {
    throw new HttpError(423, 'LOCKED', 'Too many attempts. Try again later.', {
      retry_after: Math.max(1, Math.ceil((lockedUntil - Date.now()) / 1000)),
      locked_until: lockedUntil,
    });
  }

  const session = await createSession(visitor.visitorKey, body.signals || null);
  const boot = makeBoot(session, null);
  return json(boot, 200, visitor.setCookie ? { 'set-cookie': visitor.setCookie } : {});
}
