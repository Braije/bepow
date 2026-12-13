import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const testUrl = process.env.BEPOW_TEST_MYSQL_URL;
const suite = testUrl ? describe : describe.skip;
const ROOT_URL = new URL('../', import.meta.url);
const ROOT = fileURLToPath(ROOT_URL);

function resolveBunBinary() {
  const candidates = [
    process.env.BEPOW_BUN_BIN,
    join(homedir(), '.bun', 'bin', process.platform === 'win32' ? 'bun.exe' : 'bun'),
    process.execPath,
  ];
  return candidates.find((candidate) => candidate && existsSync(candidate)) || process.execPath;
}

const BUN_BIN = resolveBunBinary();

function solveNonce(challenge, difficulty) {
  const prefix = '0'.repeat(difficulty);
  for (let nonce = 0; nonce < 10_000_000; nonce += 1) {
    const digest = createHash('sha256').update(`${challenge}:${nonce}`).digest('hex');
    if (digest.startsWith(prefix)) return nonce;
  }
  throw new Error('No nonce found.');
}

function wrongNonce(challenge, difficulty) {
  const prefix = '0'.repeat(difficulty);
  for (let nonce = 0; nonce < 100; nonce += 1) {
    const digest = createHash('sha256').update(`${challenge}:${nonce}`).digest('hex');
    if (!digest.startsWith(prefix)) return nonce;
  }
  throw new Error('No wrong nonce found.');
}

async function run(command, env = process.env) {
  const proc = Bun.spawn([BUN_BIN, ...command], {
    cwd: ROOT,
    env,
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const code = await proc.exited;
  if (code !== 0) {
    const output = `${await new Response(proc.stdout).text()}${await new Response(proc.stderr).text()}`;
    throw new Error(`Command failed (${code}): ${command.join(' ')}\n${output}`);
  }
}

suite('integration', () => {
  let server = null;
  let base = '';
  let cookie = '';

  async function post(path, body) {
    const response = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(body),
    });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    let data = {};
    try {
      data = await response.json();
    } catch {
      data = {};
    }
    return { response, data };
  }

  beforeAll(async () => {
    if (testUrl === process.env.BEPOW_MYSQL_URL) {
      throw new Error('BEPOW_TEST_MYSQL_URL must point to a separate database.');
    }

    await run(['run', 'reset'], {
      ...process.env,
      BEPOW_ENV: 'test',
      NODE_ENV: 'test',
      BEPOW_MYSQL_URL: testUrl,
    });

    const core = Bun.file(new URL('dist/bepow.js', ROOT_URL));
    const css = Bun.file(new URL('dist/bepow.css', ROOT_URL));
    if (!(await core.exists()) || !(await css.exists())) {
      await run(['run', 'build']);
    }

    const port = Number(process.env.BEPOW_TEST_PORT) || 3200 + Math.floor(Math.random() * 500);
    base = `http://127.0.0.1:${port}`;
    server = Bun.spawn([BUN_BIN, 'src/server/index.js'], {
      cwd: ROOT,
      env: {
        ...process.env,
        BEPOW_ENV: 'test',
        NODE_ENV: 'test',
        BEPOW_PORT: String(port),
        BEPOW_MYSQL_URL: testUrl,
        BEPOW_HMAC_SECRET: 'integration-test-secret-0123456789abcdef',
        BEPOW_DIFFICULTY: '3',
        BEPOW_SESSION_TTL_MS: '60000',
        BEPOW_CHALLENGE_TTL_MS: '30000',
        BEPOW_TOKEN_TTL_MS: '60000',
        BEPOW_MAX_ATTEMPTS: '3',
        BEPOW_LOCK_MS: '60000',
        BEPOW_RATE_VISITOR_MAX: '1000',
        BEPOW_RATE_IP_MAX: '10000',
      },
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
    });

    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      if (server.exitCode !== null) break;
      try {
        const response = await fetch(`${base}/healthz`);
        if (response.ok) return;
      } catch {
        // not ready yet
      }
      await Bun.sleep(100);
    }

    const exited = server.exitCode !== null;
    if (!exited) server.kill();
    await server.exited;
    const output = `${await new Response(server.stdout).text()}${await new Response(server.stderr).text()}`;
    throw new Error(`The integration server did not become ready.\n${output}`);
  });

  afterAll(async () => {
    if (server && server.exitCode === null) server.kill();
    if (server) await server.exited;
  });

  test('serves health and metrics without secrets', async () => {
    const health = await fetch(`${base}/healthz`);
    expect(health.status).toBe(200);
    const healthData = await health.json();
    expect(healthData.status).toBe('ok');
    expect(healthData.schema).toBe(1);

    const metrics = await fetch(`${base}/metrics`);
    expect(metrics.status).toBe(200);
    const metricsData = await metrics.json();
    expect(metricsData.counters).toBeDefined();
    expect(JSON.stringify(metricsData)).not.toContain('integration-test-secret');
  });

  test('runs the full ticket flow and cleans up terminal rows', async () => {
    const session = await post('/rest/bepow/session', {
      signals: { hardwareConcurrency: 8, touch: false },
    });
    expect(session.response.status).toBe(200);
    expect(session.data.sid).toMatch(/^[a-f0-9]{32}$/);
    expect(cookie).toMatch(/^bepow_vid=[a-f0-9]{32}$/);

    const challenge = await post('/rest/bepow/challenge', {
      sid: session.data.sid,
      form_id: 'demo',
    });
    expect(challenge.response.status).toBe(200);
    expect(challenge.data.difficulty).toBe(3);

    const nonce = solveNonce(challenge.data.challenge, challenge.data.difficulty);
    const solved = await post('/rest/bepow/solve', {
      sid: session.data.sid,
      challenge_id: challenge.data.challenge_id,
      nonce,
    });
    expect(solved.response.status).toBe(200);
    expect(solved.data.field.value.startsWith('v1.')).toBe(true);

    const afterSolve = await post('/rest/bepow/challenge', {
      sid: session.data.sid,
      form_id: 'demo',
    });
    expect(afterSolve.response.status).toBe(404);
    expect(afterSolve.data.error.code).toBe('SESSION_UNKNOWN');

    const check = await post('/rest/bepow/check', { ticket: solved.data.field.value });
    expect(check.response.status).toBe(200);
    expect(check.data.valid).toBe(true);

    const redeem = await post('/rest/bepow/redeem', { ticket: solved.data.field.value });
    expect(redeem.response.status).toBe(200);
    expect(redeem.data.ok).toBe(true);

    const replay = await post('/rest/bepow/redeem', { ticket: solved.data.field.value });
    expect(replay.response.status).toBe(409);
    expect(replay.data.error.code).toBe('TICKET_CONSUMED');
  });

  test('redeems a ticket through the demo form and redirects', async () => {
    const session = await post('/rest/bepow/session', {
      signals: { hardwareConcurrency: 8, touch: false },
    });
    expect(session.response.status).toBe(200);

    const challenge = await post('/rest/bepow/challenge', {
      sid: session.data.sid,
      form_id: 'contact_a',
    });
    expect(challenge.response.status).toBe(200);

    const nonce = solveNonce(challenge.data.challenge, challenge.data.difficulty);
    const solved = await post('/rest/bepow/solve', {
      sid: session.data.sid,
      challenge_id: challenge.data.challenge_id,
      nonce,
    });
    expect(solved.response.status).toBe(200);

    const form = new FormData();
    form.append('name', 'Ada');
    form.append('message', 'hello');
    form.append(solved.data.field.name, solved.data.field.value);

    const response = await fetch(`${base}/demo/submit`, {
      method: 'POST',
      body: form,
      redirect: 'manual',
    });
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/demo?ok=1');
  });

  test('locks the visitor after the configured number of failures', async () => {
    const session = await post('/rest/bepow/session', {
      signals: { hardwareConcurrency: 8, touch: false },
    });
    expect(session.response.status).toBe(200);

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const challenge = await post('/rest/bepow/challenge', {
        sid: session.data.sid,
        form_id: 'demo',
      });
      expect(challenge.response.status).toBe(200);

      const solved = await post('/rest/bepow/solve', {
        sid: session.data.sid,
        challenge_id: challenge.data.challenge_id,
        nonce: wrongNonce(challenge.data.challenge, challenge.data.difficulty),
      });

      if (attempt < 3) {
        expect(solved.response.status).toBe(422);
        expect(solved.data.attempts_left).toBe(3 - attempt);
      } else {
        expect(solved.response.status).toBe(423);
        expect(solved.data.error.code).toBe('LOCKED');
      }
    }

    const locked = await post('/rest/bepow/session', {
      signals: { hardwareConcurrency: 8, touch: false },
    });
    expect(locked.response.status).toBe(423);
    expect(locked.data.error.code).toBe('LOCKED');
  });

  test('rejects oversized JSON bodies', async () => {
    const response = await fetch(`${base}/rest/bepow/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ signals: { padding: 'x'.repeat(11 * 1024) } }),
    });
    expect(response.status).toBe(413);
    const data = await response.json();
    expect(data.error.code).toBe('BODY_TOO_LARGE');
  });
});
