import { describe, expect, test } from 'bun:test';
import { SCHEMA_VERSION, assertSchema } from '../src/server/schema.js';

function fakeDb(rows) {
  return () => Promise.resolve(rows);
}

describe('assertSchema', () => {
  test('accepts the current schema version', async () => {
    await expect(assertSchema({ db: fakeDb([{ value: SCHEMA_VERSION }]) }))
      .resolves.toBe(SCHEMA_VERSION);
  });

  test('reports a missing meta table', async () => {
    const db = () => Promise.reject(new Error('ER_NO_SUCH_TABLE'));
    await expect(assertSchema({ db })).rejects.toThrow(/bun run reset/);
  });

  test('reports an unsupported schema version', async () => {
    await expect(assertSchema({ db: fakeDb([{ value: SCHEMA_VERSION + 1 }]) }))
      .rejects.toThrow(/Unsupported schema version/);
  });

  test('reports a missing version row', async () => {
    await expect(assertSchema({ db: fakeDb([]) }))
      .rejects.toThrow(/not recorded/);
  });
});
