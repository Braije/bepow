import { config } from './config.js';
import { closeDb, pingDb } from './db.js';
import { HTML_CSP, errorResponse } from './http.js';
import { handleScript, loadCore } from './routes/script.js';
import { handleSession } from './routes/session.js';
import { handleChallenge } from './routes/challenge.js';
import { handleSolve } from './routes/solve.js';
import { handleCheck } from './routes/check.js';
import { handleRedeem } from './routes/redeem.js';
import { handleDemoSubmit } from './routes/demo.js';
import { handleLocale } from './routes/i18n.js';

const ROOT = new URL('../../', import.meta.url);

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

async function handle(request, server) {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method.toUpperCase();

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
  } catch (error) {
    console.error('[bepow] MySQL connection failed:', error.message);
    console.error('[bepow] Check BEPOW_MYSQL_URL, create the database, then run: bun run migrate');
    process.exit(1);
  }

  let server;
  try {
    server = Bun.serve({
      port: config.port,
      fetch: async (request, bunServer) => {
        try {
          return await handle(request, bunServer);
        } catch (error) {
          return errorResponse(error);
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
  console.log(`[bepow] difficulty=${config.difficulty} maxAttempts=${config.maxAttempts} sessionTtl=${config.sessionTtlMs}ms`);

  const shutdown = async () => {
    await server.stop();
    await closeDb();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

await main();
