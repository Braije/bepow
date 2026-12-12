import { readFileSync } from 'node:fs';

const url = process.env.BEPOW_MYSQL_URL || 'mysql://root:@127.0.0.1:3306/bepow';
const sql = new Bun.SQL(url);
const file = new URL('../migrations/001_init.sql', import.meta.url);
const source = readFileSync(file, 'utf8');

const statements = source
  .split(/;\s*(?:\r?\n|$)/)
  .map((statement) => statement.trim())
  .filter(Boolean);

try {
  for (const statement of statements) {
    const label = statement.replace(/\s+/g, ' ').slice(0, 80);
    console.log(`> ${label}...`);
    await sql.unsafe(statement);
  }
  console.log('Migration OK.');
} catch (error) {
  console.error('Migration failed:', error.message);
  process.exitCode = 1;
} finally {
  await sql.close();
}
