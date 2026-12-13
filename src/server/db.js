import { config } from './config.js';

export const sql = new Bun.SQL(config.mysqlUrl, { connectionTimeout: 10 });

export async function pingDb() {
  await sql`SELECT 1 AS ok`;
}

export function numberOrNull(value) {
  if (value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export async function closeDb() {
  await sql.close();
}
