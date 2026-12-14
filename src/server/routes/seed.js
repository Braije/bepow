import { json } from '../http.js';
import { issueSeed } from '../seed.js';
import { resolveVisitor, ensureVisitor, getLock } from '../visitor.js';
import { enforceRateLimit } from '../limits.js';
import { inc } from '../metrics.js';
import { schedulePurge } from '../purge.js';

export async function handleSeed(request, server) {
  const visitor = resolveVisitor(request, server);
  enforceRateLimit('seed', { visitorKey: visitor.visitorKey, ipHash: visitor.ipHash });
  await ensureVisitor(visitor);
  const lockedUntil = await getLock(visitor.visitorKey, visitor.fingerprintKey);
  inc('seeds_issued');
  schedulePurge();

  const headers = visitor.setCookie ? { 'set-cookie': visitor.setCookie } : {};
  return json({
    seed: issueSeed(),
    now: Date.now(),
    lockedUntil: lockedUntil ? Number(lockedUntil) : null,
  }, 200, headers);
}
