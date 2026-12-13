import { config, configErrors, configWarnings } from './config.js';
import { closeDb, pingDb } from './db.js';
import { HTML_CSP, errorResponse, json } from './http.js';
import { handleScript, loadCore } from './routes/script.js';
import { handleSession } from './routes/session.js';
import { handleChallenge } from './routes/challenge.js';
import { handleSolve } from './routes/solve.js';
import { handleCheck } from './routes/check.js';
import { handleRedeem } from './routes/redeem.js';
import { handleDemoSubmit } from './routes/demo.js';
import { handleLocale } from './routes/i18n.js';
import { assertSchema, SCHEMA_VERSION } from './schema.js';
import { inc, snapshot } from './metrics.js';

const ROOT = new URL('../../', import.meta.url);
const MAX_REQUEST_BODY = 128 * 1024;

let inFlight = 0;

async function serveFile(relativePath, contentType) {
  const file = Bun.file(new URL(relativePath, ROOT));
  if (!(await file.exists())) return new Response('Not found', { status: 404 });
  return new Response(file, {
    headers: {
      'content-type': contentType,
      'cache-control': 'no-cache',
      'x-content-type-options': 'nosniff',
    },
  });
}

async function serveDemo() {
  const file = Bun.file(new URL('public/demo.html', ROOT));
  if (!(await file.exists())) return new Response('demo.html missing', { status: 500 });
  return new Response(await file.text(), {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': HTML_CSP,
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
    },
  });
}

async function handleHealth() {
  const started = performance.now();
  try {
    await pingDb();
    return json({
      status: 'ok',
      schema: SCHEMA_VERSION,
      uptime_s: snapshot().uptime_s,
      db_latency_ms: Math.max(0, Math.round(performance.now() - started)),
    });
  } catch (error) {
    console.error('[bepow] healthz failed:', error?.message || error);
    return json({ status: 'unavailable' }, 503);
  }
}

async function handle(request, server) {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method.toUpperCase();

  if (method === 'GET' && pathname === '/healthz') {
    return handleHealth();
  }
  if (method === 'GET' && pathname === '/metrics') {
    return json(snapshot());
  }

  if (method === 'GET' && (pathname === '/' || pathname === '/demo' || pathname === '/demo.html')) {
    return serveDemo();
  }

  if (method === 'GET' && pathname === '/static/bepow.css') {
    return serveFile('dist/bepow.css', 'text/css; charset=utf-8');
  }
  if (method === 'GET' && pathname === '/static/demo.css') {
    return serveFile('public/demo.css', 'text/css; charset=utf-8');
  }
  if (method === 'GET' && pathname === '/static/demo.js') {
    return serveFile('public/demo.js', 'text/javascript; charset=utf-8');
  }
  if (method === 'GET' && pathname === '/static/pow-worker.js') {
    return serveFile('dist/pow-worker.js', 'text/javascript; charset=utf-8');
  }

  if (method === 'GET' && pathname === '/rest/bepow/bepow.js') {
    return handleScript(request, server);
  }
  const localeMatch = /^\/rest\/bepow\/i18n\/([a-z]{2})\.json$/.exec(pathname);
  if (method === 'GET' && localeMatch) {
    return handleLocale(request, localeMatch[1]);
  }
  if (method === 'POST' && pathname === '/rest/bepow/session') {
    return handleSession(request, server);
  }
  if (method === 'POST' && pathname === '/rest/bepow/challenge') {
    return handleChallenge(request, server);
  }
  if (method === 'POST' && pathname === '/rest/bepow/solve') {
    return handleSolve(request, server);
  }
  if (method === 'POST' && pathname === '/rest/bepow/check') {
    return handleCheck(request, server);
  }
  if (method === 'POST' && pathname === '/rest/bepow/redeem') {
    return handleRedeem(request, server);
  }
  if (method === 'POST' && pathname === '/demo/submit') {
    return handleDemoSubmit(request, server);
  }

  return new Response('Not found', {
    status: 404,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}

async function main() {
  for (const warning of configWarnings) {
    console.warn(`[bepow] ${warning}`);
  }
  if (configErrors.length) {
    for (const error of configErrors) {
      console.error(`[bepow] ${error}`);
    }
    console.error('[bepow] Refusing to start with an invalid configuration.');
    process.exit(1);
  }

  try {
    loadCore();
  } catch (error) {
    console.error('[bepow] dist/bepow.js is missing. Run: bun run build');
    console.error(`[bepow] ${error.message}`);
    process.exit(1);
  }

  if (!(await Bun.file(new URL('dist/bepow.css', ROOT)).exists())) {
    console.error('[bepow] dist/bepow.css is missing. Run: bun run build');
    process.exit(1);
  }

  try {
    await pingDb();
    await assertSchema();
  } catch (error) {
    console.error('[bepow] Database check failed:', error.message);
    console.error('[bepow] Check BEPOW_MYSQL_URL, then run: bun run reset');
    process.exit(1);
  }

  let server;
  try {
    server = Bun.serve({
      port: config.port,
      maxRequestBodySize: MAX_REQUEST_BODY,
      idleTimeout: 30,
      fetch: async (request, bunServer) => {
        if (inFlight >= config.maxInFlight) {
          inc('server_busy');
          return json(
            { error: { code: 'SERVER_BUSY', message: 'Server busy. Try again later.' } },
            503,
            { 'retry-after': '1' },
          );
        }
        inFlight += 1;
        try {
          return await handle(request, bunServer);
        } catch (error) {
          return errorResponse(error);
        } finally {
          inFlight -= 1;
        }
      },
    });
  } catch (error) {
    if (error?.code === 'EADDRINUSE') {
      console.error(`[bepow] Port ${config.port} is already in use.`);
      console.error('[bepow] Set BEPOW_PORT in .env (e.g. BEPOW_PORT=3101) or free the port.');
      process.exit(1);
    }
    throw error;
  }

  console.log(`[bepow] listening on http://localhost:${server.port}/demo`);
  console.log(`[bepow] schema=${SCHEMA_VERSION} difficulty=${config.difficulty} maxAttempts=${config.maxAttempts} sessionTtl=${config.sessionTtlMs}ms`);
  console.log(`[bepow] rateLimit=${config.rateLimit.visitorMax}/visitor ${config.rateLimit.ipMax}/ip per ${config.rateLimit.windowMs}ms maxInFlight=${config.maxInFlight}`);
  console.log(`[bepow] purge every ${config.purge.intervalMs}ms (margin ${config.purge.expiryMarginMs}ms, visitor retention ${config.purge.visitorRetentionMs}ms)`);

  const shutdown = async () => {
    await server.stop();
    await closeDb();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

await main();
