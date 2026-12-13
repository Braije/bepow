import { readFileSync } from 'node:fs';
import { config } from '../config.js';
import { resolveVisitor, ensureVisitor, getLock } from '../visitor.js';
import { createSession, makeBoot } from '../session.js';
import { getCatalog, normalizeLocale } from '../i18n.js';
import { enforceRateLimit } from '../limits.js';
import { inc } from '../metrics.js';
import { schedulePurge } from '../purge.js';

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
  enforceRateLimit('script', { visitorKey: visitor.visitorKey, ipHash: visitor.ipHash });
  await ensureVisitor(visitor);
  const lockedUntil = await getLock(visitor.visitorKey, visitor.fingerprintKey);
  const session = await createSession(visitor.visitorKey, null);
  inc('scripts_served');
  inc('sessions_created');
  schedulePurge();
  const boot = makeBoot(session, lockedUntil);

  // ``?lang=xx`` forces a single catalog: no detection, no fallback, no
  // runtime fetch. Without it, the core detects the locale and fetches the
  // missing catalog on demand.
  const requested = new URL(request.url).searchParams.get('lang');
  let i18nScript = '';
  if (requested !== null) {
    const locale = normalizeLocale(requested) || 'en';
    const catalog = locale === 'en' ? null : getCatalog(locale);
    const payload = catalog
      ? { forced: true, locale, catalog }
      : { forced: true, locale };
    i18nScript = `globalThis.__BEPOW_I18N__ = ${JSON.stringify(payload)};\n`;
  }

  const body = `globalThis.__BEPOW_BOOT__ = ${JSON.stringify(boot)};\n${i18nScript}${coreSource}\n`;

  const headers = {
    'content-type': 'application/javascript; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  };
  if (visitor.setCookie) headers['set-cookie'] = visitor.setCookie;

  return new Response(body, { headers });
}
