import { describe, expect, test } from 'bun:test';
import { maybePurge, purgeCutoffs, runPurge } from '../src/server/purge.js';

const cutoffs = { now: 10000, expiredBefore: 9000, staleVisitorsBefore: 5000 };

function createFakeDb({ affected = () => 0 } = {}) {
  const calls = [];
  const db = (strings, ...values) => {
    const text = strings.join('?').replace(/\s+/g, ' ').trim();
    calls.push({ text, values });
    return Promise.resolve({ affectedRows: affected(text, values) });
  };
  db.calls = calls;
  return db;
}

const tableOf = (text) => /^(?:DELETE FROM|UPDATE)\s+(\w+)/.exec(text)?.[1] || null;

describe('purgeCutoffs', () => {
  test('derives retention boundaries from the current time', () => {
    expect(purgeCutoffs({ now: 10000, expiryMarginMs: 1000, visitorRetentionMs: 5000 }))
      .toEqual({ now: 10000, expiredBefore: 9000, staleVisitorsBefore: 5000 });
  });
});

describe('runPurge', () => {
  test('runs the five bounded cleanup statements in order', async () => {
    const db = createFakeDb({ affected: (text) => (text.startsWith('DELETE') ? 1 : 0) });
    const result = await runPurge({ db, cutoffs, batchSize: 10, maxBatches: 3 });

    expect(result.deleted).toEqual({ sessions: 1, challenges: 1, tickets: 1, visitors: 1 });
    expect(db.calls.map((call) => tableOf(call.text))).toEqual([
      'bepow_sessions',
      'bepow_challenges',
      'bepow_tickets',
      'bepow_visitors',
      'bepow_visitors',
    ]);

    const [sessions, challenges, tickets, visitorUpdate, visitorDelete] = db.calls;
    expect(sessions.values[0]).toBe(9000);
    expect(challenges.values[0]).toBe(9000);
    expect(tickets.values).toEqual([9000, 9000, 10]);
    expect(visitorUpdate.values).toEqual([10000, 10000, 10]);
    expect(visitorDelete.values).toEqual([10000, 5000, 10]);
  });

  test('stops a table loop when a batch is not full', async () => {
    let sessionCalls = 0;
    const db = createFakeDb({
      affected: (text) => {
        if (text.startsWith('DELETE FROM bepow_sessions')) {
          sessionCalls += 1;
          return sessionCalls <= 2 ? 2 : 0;
        }
        return 0;
      },
    });

    const result = await runPurge({ db, cutoffs, batchSize: 2, maxBatches: 5 });
    expect(result.deleted.sessions).toBe(4);
    expect(db.calls.filter((call) => tableOf(call.text) === 'bepow_sessions')).toHaveLength(3);
  });

  test('respects the max batch count', async () => {
    let sessionCalls = 0;
    const db = createFakeDb({
      affected: (text) => {
        if (text.startsWith('DELETE FROM bepow_sessions')) {
          sessionCalls += 1;
          return 2;
        }
        return 0;
      },
    });

    const result = await runPurge({ db, cutoffs, batchSize: 2, maxBatches: 3 });
    expect(result.deleted.sessions).toBe(6);
    expect(sessionCalls).toBe(3);
  });
});

describe('maybePurge', () => {
  test('does nothing when another process already purged in the interval', async () => {
    const db = createFakeDb({ affected: (text) => (text.includes('UPDATE bepow_meta') ? 0 : 1) });
    expect(await maybePurge({ db, now: 10000, intervalMs: 5000 })).toBeNull();
    expect(db.calls).toHaveLength(1);
  });

  test('runs the purge when the meta row can be claimed', async () => {
    const db = createFakeDb({ affected: (text) => (text.includes('UPDATE bepow_meta') ? 1 : 0) });
    const result = await maybePurge({
      db,
      now: 10000,
      intervalMs: 5000,
      cutoffs,
      batchSize: 10,
    });

    expect(result).not.toBeNull();
    expect(db.calls[0].values).toEqual([10000, 'last_purge', 5000]);
    expect(db.calls).toHaveLength(6);
  });
});
