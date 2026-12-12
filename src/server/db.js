import { config } from './config.js';

export const sql = new Bun.SQL(config.mysqlUrl);

export async function pingDb() {
  await sql`SELECT 1 AS ok`;
}

export function numberOrNull(value) {
  if (value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function parseJson(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

export async function closeDb() {
  await sql.close();
}
