import { config } from './config.js';
import { sql } from './db.js';
import { inc } from './metrics.js';

export const LAST_PURGE_KEY = 'last_purge';

let running = false;

export function purgeCutoffs({
  now = Date.now(),
  expiryMarginMs = config.purge.expiryMarginMs,
  visitorRetentionMs = config.purge.visitorRetentionMs,
} = {}) {
  return {
    now,
    expiredBefore: now - expiryMarginMs,
    staleVisitorsBefore: now - visitorRetentionMs,
  };
}

async function deleteBatches(db, query, { batchSize, maxBatches }) {
  let total = 0;
  for (let index = 0; index < maxBatches; index += 1) {
    const result = await query(db, batchSize);
    const affected = Number(result?.affectedRows ?? 0);
    total += affected;
    if (affected < batchSize) break;
  }
  return total;
}

export async function runPurge({
  db = sql,
  cutoffs = purgeCutoffs(),
  now = cutoffs.now,
  batchSize = config.purge.batchSize,
  maxBatches = config.purge.maxBatches,
} = {}) {
  if (running) return null;
  running = true;
  const started = performance.now();
  const options = { batchSize, maxBatches };
  const deleted = { sessions: 0, challenges: 0, tickets: 0, visitors: 0 };

  try {
    deleted.sessions = await deleteBatches(
      db,
      (database, limit) => database`DELETE FROM bepow_sessions
                                    WHERE expires_at < ${cutoffs.expiredBefore}
                                    LIMIT ${limit}`,
      options,
    );

    deleted.challenges = await deleteBatches(
      db,
      (database, limit) => database`DELETE FROM bepow_challenges
                                    WHERE expires_at < ${cutoffs.expiredBefore}
                                    LIMIT ${limit}`,
      options,
    );

    deleted.tickets = await deleteBatches(
      db,
      (database, limit) => database`DELETE FROM bepow_tickets
                                    WHERE expires_at < ${cutoffs.expiredBefore}
                                       OR (consumed_at IS NOT NULL AND consumed_at < ${cutoffs.expiredBefore})
                                    LIMIT ${limit}`,
      options,
    );

    await db`UPDATE bepow_visitors
             SET lock_until = NULL, strikes = 0, updated_at = ${now}
             WHERE lock_until IS NOT NULL AND lock_until < ${now}
             LIMIT ${batchSize}`;

    deleted.visitors = await deleteBatches(
      db,
      (database, limit) => database`DELETE FROM bepow_visitors
                                    WHERE (lock_until IS NULL OR lock_until < ${now})
                                      AND updated_at < ${cutoffs.staleVisitorsBefore}
                                    LIMIT ${limit}`,
      options,
    );

    const total = Object.values(deleted).reduce((sum, value) => sum + value, 0);
    inc('purge_runs');
    if (total > 0) inc('purge_deleted_total', total);
    return { deleted, total, duration_ms: Math.round(performance.now() - started) };
  } finally {
    running = false;
  }
}

export async function maybePurge({
  db = sql,
  now = Date.now(),
  intervalMs = config.purge.intervalMs,
  ...options
} = {}) {
  const result = await db`UPDATE bepow_meta
                          SET value = ${now}
                          WHERE name = ${LAST_PURGE_KEY} AND value < ${now - intervalMs}`;
  if (Number(result?.affectedRows ?? 0) === 0) return null;
  return runPurge({ db, now, ...options });
}

export function schedulePurge() {
  void maybePurge().catch((error) => {
    console.error('[bepow] purge failed:', error?.message || error);
  });
}
