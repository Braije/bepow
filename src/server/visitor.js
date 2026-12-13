import { config } from './config.js';
import { sql } from './db.js';
import { hmacHex, randomHex } from './crypto.js';
import { parseCookies } from './http.js';

const COOKIE_RE = /^[a-f0-9]{32}$/;

export function requestIp(request, server) {
  if (config.trustProxy) {
    const forwarded = request.headers.get('x-forwarded-for');
    if (forwarded) return forwarded.split(',')[0].trim();
    const real = request.headers.get('x-real-ip');
    if (real) return real.trim();
  }
  try {
    const info = server.requestIP(request);
    return info?.address || '0.0.0.0';
  } catch {
    return '0.0.0.0';
  }
}

function buildCookie(id, request) {
  const secure = config.cookieSecure || new URL(request.url).protocol === 'https:';
  return `${config.cookieName}=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${config.cookieMaxAge}${secure ? '; Secure' : ''}`;
}

export function resolveIpHash(request, server) {
  const ip = requestIp(request, server);
  return hmacHex(config.hmacSecret, `ip|${ip}`);
}

export function resolveVisitor(request, server, signals = null) {
  const cookies = parseCookies(request);
  const existing = cookies.get(config.cookieName) || '';
  const valid = COOKIE_RE.test(existing);
  const cookieId = valid ? existing : randomHex(16);
  const ipHash = resolveIpHash(request, server);
  const ua = request.headers.get('user-agent') || '';
  const lang = request.headers.get('accept-language') || '';

  // Cookie first: stable identity. The server-side fingerprint (IP + UA +
  // language) is the fallback lock key when cookies are cleared or blocked.
  const visitorKey = hmacHex(config.hmacSecret, `visitor|cookie|${cookieId}`);
  const fingerprintKey = hmacHex(config.hmacSecret, `visitor|fingerprint|${ipHash}|${ua}|${lang}`);

  return {
    visitorKey,
    fingerprintKey,
    cookieId,
    setCookie: valid ? null : buildCookie(cookieId, request),
    ipHash,
    ua,
    lang,
    signals,
  };
}

export async function ensureVisitor(visitor) {
  const now = Date.now();
  const data = JSON.stringify({
    ipHash: visitor.ipHash,
    ua: visitor.ua,
    language: visitor.lang || '',
    ...(visitor.signals && typeof visitor.signals === 'object' ? visitor.signals : {}),
  });
  await sql`INSERT INTO bepow_visitors (visitor_key, fingerprint_key, strikes, lock_until, signals, updated_at)
            VALUES (${visitor.visitorKey}, ${visitor.fingerprintKey || null}, 0, NULL, ${data}, ${now})
            ON DUPLICATE KEY UPDATE
              fingerprint_key = VALUES(fingerprint_key),
              signals = VALUES(signals),
              updated_at = VALUES(updated_at)`;
}

export async function getLock(visitorKey, fingerprintKey = null) {
  const rows = await sql`SELECT lock_until FROM bepow_visitors
                         WHERE (visitor_key = ${visitorKey} OR fingerprint_key = ${fingerprintKey})
                           AND lock_until IS NOT NULL
                         ORDER BY lock_until DESC
                         LIMIT 1`;
  if (!rows.length) return null;

  const until = Number(rows[0].lock_until || 0);
  if (until > Date.now()) return until;

  await sql`UPDATE bepow_visitors
            SET lock_until = NULL, strikes = 0, updated_at = ${Date.now()}
            WHERE (visitor_key = ${visitorKey} OR fingerprint_key = ${fingerprintKey})
              AND lock_until IS NOT NULL`;
  return null;
}

export async function lockVisitor(visitorKey, fingerprintKey = null, durationMs = config.lockMs) {
  const now = Date.now();
  const until = now + durationMs;

  await sql`INSERT INTO bepow_visitors (visitor_key, fingerprint_key, strikes, lock_until, signals, updated_at)
            VALUES (${visitorKey}, ${fingerprintKey}, 1, ${until}, NULL, ${now})
            ON DUPLICATE KEY UPDATE
              strikes = strikes + 1,
              lock_until = VALUES(lock_until),
              updated_at = VALUES(updated_at)`;

  // Propagate the lock to sibling rows sharing the same server fingerprint.
  if (fingerprintKey) {
    await sql`UPDATE bepow_visitors
              SET lock_until = ${until}, updated_at = ${now}
              WHERE fingerprint_key = ${fingerprintKey} AND visitor_key <> ${visitorKey}`;
  }

  return until;
}
