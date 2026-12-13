const DEV_HMAC_SECRET = 'dev-secret-change-me';
const DEFAULT_MYSQL_URL = 'mysql://root:@127.0.0.1:3306/bepow';

const integer = (value, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.trunc(number) : fallback;
};

const boolean = (value) => String(value || '').toLowerCase() === 'true';

export function isProduction(env = {}) {
  return String(env.BEPOW_ENV || '').toLowerCase() === 'production'
    || String(env.NODE_ENV || '').toLowerCase() === 'production';
}

export function validateConfig(env = {}) {
  const production = isProduction(env);
  const errors = [];
  const warnings = [];
  const secret = String(env.BEPOW_HMAC_SECRET || '').trim();
  const mysqlUrl = String(env.BEPOW_MYSQL_URL || '').trim();

  if (production) {
    if (!secret) {
      errors.push('BEPOW_HMAC_SECRET is required in production.');
    } else if (secret.length < 32) {
      errors.push('BEPOW_HMAC_SECRET must contain at least 32 characters in production.');
    }
    if (!mysqlUrl) {
      errors.push('BEPOW_MYSQL_URL is required in production.');
    }
  } else if (!secret) {
    warnings.push('BEPOW_HMAC_SECRET is not set; using the development secret.');
  }

  const config = Object.freeze({
    production,
    port: integer(env.BEPOW_PORT, 3100),
    mysqlUrl: mysqlUrl || DEFAULT_MYSQL_URL,
    hmacSecret: secret || DEV_HMAC_SECRET,
    sessionTtlMs: Math.max(1000, integer(env.BEPOW_SESSION_TTL_MS, 300000)),
    challengeTtlMs: Math.max(1000, integer(env.BEPOW_CHALLENGE_TTL_MS, 120000)),
    tokenTtlMs: Math.max(1000, integer(env.BEPOW_TOKEN_TTL_MS, 300000)),
    lockMs: Math.max(1000, integer(env.BEPOW_LOCK_MS, 900000)),
    difficulty: Math.min(7, Math.max(3, integer(env.BEPOW_DIFFICULTY, 5))),
    maxAttempts: Math.max(1, integer(env.BEPOW_MAX_ATTEMPTS, 3)),
    cookieName: 'bepow_vid',
    cookieMaxAge: 86400,
    cookieSecure: boolean(env.BEPOW_COOKIE_SECURE),
    trustProxy: boolean(env.BEPOW_TRUST_PROXY),
    rateLimit: Object.freeze({
      windowMs: Math.max(1000, integer(env.BEPOW_RATE_WINDOW_MS, 60000)),
      visitorMax: Math.max(1, integer(env.BEPOW_RATE_VISITOR_MAX, 30)),
      ipMax: Math.max(1, integer(env.BEPOW_RATE_IP_MAX, 600)),
    }),
    maxInFlight: Math.max(1, integer(env.BEPOW_MAX_IN_FLIGHT, 200)),
    purge: Object.freeze({
      intervalMs: Math.max(60000, integer(env.BEPOW_PURGE_INTERVAL_MS, 3600000)),
      batchSize: Math.min(5000, Math.max(1, integer(env.BEPOW_PURGE_BATCH_SIZE, 500))),
      maxBatches: Math.min(100, Math.max(1, integer(env.BEPOW_PURGE_MAX_BATCHES, 20))),
      expiryMarginMs: Math.max(0, integer(env.BEPOW_PURGE_EXPIRY_MARGIN_MS, 3600000)),
      visitorRetentionMs: Math.max(86400000, integer(env.BEPOW_VISITOR_RETENTION_MS, 2592000000)),
    }),
    assets: Object.freeze({
      api: '/rest/bepow',
      worker: '/static/pow-worker.js',
      css: '/static/bepow.css',
      i18n: '/rest/bepow/i18n',
    }),
  });

  return { config, errors, warnings };
}

const initial = validateConfig(process.env);

export const config = initial.config;
export const configErrors = Object.freeze(initial.errors);
export const configWarnings = Object.freeze(initial.warnings);
