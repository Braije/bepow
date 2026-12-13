const integer = (value, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.trunc(number) : fallback;
};

export const config = Object.freeze({
  port: integer(process.env.BEPOW_PORT, 3100),
  mysqlUrl: process.env.BEPOW_MYSQL_URL || 'mysql://root:@127.0.0.1:3306/bepow',
  hmacSecret: process.env.BEPOW_HMAC_SECRET || 'dev-secret-change-me',
  sessionTtlMs: Math.max(1000, integer(process.env.BEPOW_SESSION_TTL_MS, 300000)),
  challengeTtlMs: Math.max(1000, integer(process.env.BEPOW_CHALLENGE_TTL_MS, 120000)),
  tokenTtlMs: Math.max(1000, integer(process.env.BEPOW_TOKEN_TTL_MS, 300000)),
  lockMs: Math.max(1000, integer(process.env.BEPOW_LOCK_MS, 900000)),
  difficulty: Math.min(7, Math.max(3, integer(process.env.BEPOW_DIFFICULTY, 5))),
  maxAttempts: Math.max(1, integer(process.env.BEPOW_MAX_ATTEMPTS, 3)),
  cookieName: 'bepow_vid',
  cookieMaxAge: 86400,
  cookieSecure: String(process.env.BEPOW_COOKIE_SECURE || '').toLowerCase() === 'true',
  trustProxy: String(process.env.BEPOW_TRUST_PROXY || '').toLowerCase() === 'true',
  assets: Object.freeze({
    api: '/rest/bepow',
    worker: '/static/pow-worker.js',
    css: '/static/bepow.css',
    i18n: '/rest/bepow/i18n',
  }),
});

if (!process.env.BEPOW_HMAC_SECRET) {
  console.warn('[bepow] BEPOW_HMAC_SECRET is not set; using the development secret.');
}
