import { sql } from './db.js';

export const SCHEMA_VERSION = 1;

export async function assertSchema({ db = sql } = {}) {
  let rows;
  try {
    rows = await db`SELECT value FROM bepow_meta WHERE name = 'schema_version' LIMIT 1`;
  } catch (error) {
    throw new Error('The bepow_meta table is missing. Run: bun run reset', { cause: error });
  }
  if (!rows.length) {
    throw new Error('The schema version is not recorded. Run: bun run reset');
  }
  const version = Number(rows[0].value);
  if (version !== SCHEMA_VERSION) {
    throw new Error(
      `Unsupported schema version ${version} (expected ${SCHEMA_VERSION}). `
      + 'Run: bun run reset (this drops and recreates the database).',
    );
  }
  return version;
}
