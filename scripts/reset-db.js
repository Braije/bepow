import { readFileSync } from 'node:fs';

const DEFAULT_URL = 'mysql://root:@127.0.0.1:3306/bepow';
const SCHEMA_FILE = new URL('../database/schema.sql', import.meta.url);

const production = String(process.env.BEPOW_ENV || '').toLowerCase() === 'production'
  || String(process.env.NODE_ENV || '').toLowerCase() === 'production';
const confirmed = ['1', 'true', 'yes'].includes(
  String(process.env.BEPOW_RESET_CONFIRM || '').toLowerCase(),
);

if (production && !confirmed) {
  console.error('[reset] Refusing to reset a production database. Set BEPOW_RESET_CONFIRM=yes to confirm.');
  process.exit(1);
}

function parseTarget(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error('BEPOW_MYSQL_URL is not a valid URL.');
  }
  if (!['mysql:', 'mysql2:', 'mariadb:'].includes(url.protocol)) {
    throw new Error('BEPOW_MYSQL_URL must use mysql://, mysql2:// or mariadb://.');
  }

  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!database) {
    throw new Error('BEPOW_MYSQL_URL must include a database name (for example /bepow).');
  }

  const admin = new URL(url.toString());
  admin.pathname = '/';

  return {
    database,
    adminUrl: admin.toString(),
    databaseUrl: url.toString(),
    host: url.host,
  };
}

function quoteIdentifier(value) {
  return `\`${String(value).replace(/`/g, '``')}\``;
}

function splitStatements(source) {
  return source
    .split(/;\s*(?:\r?\n|$)/)
    .map((statement) => statement.trim())
    .filter(Boolean);
}

let target;
try {
  target = parseTarget(process.env.BEPOW_MYSQL_URL || DEFAULT_URL);
} catch (error) {
  console.error(`[reset] ${error.message}`);
  process.exit(1);
}

let schemaSource;
try {
  schemaSource = readFileSync(SCHEMA_FILE, 'utf8');
} catch (error) {
  console.error(`[reset] Cannot read database/schema.sql: ${error.message}`);
  process.exit(1);
}

const identifier = quoteIdentifier(target.database);
const statements = splitStatements(schemaSource);

console.log(`[reset] target ${target.host}/${target.database}`);
console.log(`[reset] dropping and recreating database ${identifier}`);

const admin = new Bun.SQL(target.adminUrl, { connectionTimeout: 10 });
try {
  await admin.unsafe(`DROP DATABASE IF EXISTS ${identifier}`);
  await admin.unsafe(`CREATE DATABASE ${identifier} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
} catch (error) {
  console.error('[reset] database reset failed:', error.message);
  process.exitCode = 1;
} finally {
  await admin.close();
}

if (process.exitCode) {
  process.exit(process.exitCode);
}

console.log('[reset] applying database/schema.sql');

const db = new Bun.SQL(target.databaseUrl, { connectionTimeout: 10 });
try {
  for (const statement of statements) {
    const label = statement
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('--'))
      .join(' ')
      .replace(/\s+/g, ' ')
      .slice(0, 80);
    console.log(`> ${label}...`);
    await db.unsafe(statement);
  }
  console.log('[reset] OK');
} catch (error) {
  console.error('[reset] schema application failed:', error.message);
  process.exitCode = 1;
} finally {
  await db.close();
}
