import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const HOOKS_DIR = join(ROOT, '.git', 'hooks');
const SOURCE = join(ROOT, 'scripts', 'hook');
const HOOKS = ['pre-push', 'post-merge', 'post-rewrite'];

if (!existsSync(join(ROOT, '.git'))) {
  console.error('Not a Git repository.');
  process.exit(1);
}

if (!existsSync(SOURCE)) {
  console.error('Missing scripts/hook.');
  process.exit(1);
}

const template = readFileSync(SOURCE, 'utf8').replace(/\r\n/g, '\n');
mkdirSync(HOOKS_DIR, { recursive: true });

for (const name of HOOKS) {
  const target = join(HOOKS_DIR, name);
  writeFileSync(target, template, { mode: 0o755 });
  chmodSync(target, 0o755);
  console.log(`installed .git/hooks/${name}`);
}
