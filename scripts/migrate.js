import { readdirSync, readFileSync } from 'node:fs';

const url = process.env.BEPOW_MYSQL_URL || 'mysql://root:@127.0.0.1:3306/bepow';
const sql = new Bun.SQL(url);
const dir = new URL('../migrations/', import.meta.url);
const files = readdirSync(dir)
  .filter((file) => file.endsWith('.sql'))
  .sort();

try {
  for (const file of files) {
    const source = readFileSync(new URL(file, dir), 'utf8');
    const statements = source
      .split(/;\s*(?:\r?\n|$)/)
      .map((statement) => statement.trim())
      .filter(Boolean);

    for (const statement of statements) {
      const label = statement.replace(/\s+/g, ' ').slice(0, 80);
      console.log(`> [${file}] ${label}...`);
      await sql.unsafe(statement);
    }
  }
  console.log('Migration OK.');
} catch (error) {
  console.error('Migration failed:', error.message);
  process.exitCode = 1;
} finally {
  await sql.close();
}
