import { watch } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const BUN = process.execPath;
const DEBOUNCE_MS = 200;

let server = null;
let timer = null;
let queued = null;
let draining = false;
let cssTimer = null;

const log = (message) => console.log(`[dev] ${message}`);

async function build() {
  log('building client and worker');
  const proc = Bun.spawn([BUN, 'run', 'build'], {
    cwd: ROOT,
    stdin: 'ignore',
    stdout: 'inherit',
    stderr: 'inherit',
  });
  const code = await proc.exited;
  if (code !== 0) {
    console.error('[dev] build failed; keeping the previous server');
    return false;
  }
  return true;
}

async function stopServer() {
  if (!server) return;
  const current = server;
  server = null;
  try {
    current.kill();
  } catch {
    // already gone
  }
  try {
    await current.exited;
  } catch {
    // ignore
  }
}

function startServer() {
  server = Bun.spawn([BUN, 'src/server/index.js'], {
    cwd: ROOT,
    stdin: 'ignore',
    stdout: 'inherit',
    stderr: 'inherit',
    env: process.env,
  });
  log(`server pid ${server.pid}`);
}

async function restart(rebuild) {
  if (rebuild && !(await build())) return;
  await stopServer();
  startServer();
}

async function drain() {
  if (draining) return;
  draining = true;
  try {
    while (queued !== null) {
      const rebuild = queued;
      queued = null;
      await restart(rebuild);
    }
  } finally {
    draining = false;
  }
}

function schedule(rebuild) {
  queued = queued === null ? rebuild : queued || rebuild;
  clearTimeout(timer);
  timer = setTimeout(() => {
    void drain();
  }, DEBOUNCE_MS);
}

async function buildCss() {
  const proc = Bun.spawn([BUN, 'run', 'build:css'], {
    cwd: ROOT,
    stdin: 'ignore',
    stdout: 'inherit',
    stderr: 'inherit',
  });
  const code = await proc.exited;
  if (code !== 0) {
    console.error('[dev] CSS build failed');
    return;
  }
  log('CSS rebuilt; refresh the browser');
}

function scheduleCss() {
  clearTimeout(cssTimer);
  cssTimer = setTimeout(() => {
    void buildCss();
  }, DEBOUNCE_MS);
}

function watchPath(path, handler) {
  try {
    watch(join(ROOT, path), { recursive: true }, (event, filename) => {
      handler(String(filename || ''));
    });
  } catch (error) {
    console.error(`[dev] cannot watch ${path}:`, error?.message || error);
  }
}

function watchAll() {
  watchPath('src/server', (file) => {
    log(`server change: ${file}`);
    schedule(false);
  });

  for (const dir of ['src/client', 'src/worker', 'src/shared']) {
    watchPath(dir, (file) => {
      log(`client change: ${dir}/${file}`);
      schedule(true);
    });
  }

  watchPath('public', (file) => {
    if (file.endsWith('bepow.css')) {
      log(`css change: public/${file}`);
      scheduleCss();
      return;
    }
    log(`static change: public/${file} (refresh the browser)`);
  });

  watchPath('database', (file) => {
    log(`schema change: database/${file} (run: bun run reset, then restart the server)`);
  });
}

async function shutdown() {
  await stopServer();
  process.exit(0);
}

process.on('SIGINT', () => {
  void shutdown();
});
process.on('SIGTERM', () => {
  void shutdown();
});

const built = await build();
if (built) startServer();
else log('initial build failed; the watcher will retry on the next change');

watchAll();
