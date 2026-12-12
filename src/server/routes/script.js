import { readFileSync } from 'node:fs';
import { config } from '../config.js';
import { resolveVisitor, ensureVisitor, getLock } from '../visitor.js';
import { createSession, makeBoot } from '../session.js';

let coreSource = null;

export function loadCore() {
  const file = new URL('../../../dist/bepow.js', import.meta.url);
  coreSource = readFileSync(file, 'utf8');
}

export async function handleScript(request, server) {
  if (!coreSource) {
    return new Response('/* be-pow core not built. Run: bun run build */', {
      status: 500,
      headers: {
        'content-type': 'application/javascript; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  }

  const visitor = resolveVisitor(request, server);
  await ensureVisitor(visitor);
  const lockedUntil = await getLock(visitor.visitorKey, visitor.fingerprintKey);
  const session = await createSession(visitor.visitorKey, null);
  const boot = makeBoot(session, lockedUntil);
  const body = `globalThis.__BEPOW_BOOT__ = ${JSON.stringify(boot)};\n${coreSource}\n`;

  const headers = {
    'content-type': 'application/javascript; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  };
  if (visitor.setCookie) headers['set-cookie'] = visitor.setCookie;

  return new Response(body, { headers });
}
