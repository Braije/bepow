import { describe, expect, test } from 'bun:test';
import { validateConfig } from '../src/server/config.js';

const productionEnv = {
  BEPOW_ENV: 'production',
  BEPOW_HMAC_SECRET: 'a'.repeat(32),
  BEPOW_MYSQL_URL: 'mysql://bepow:secret@127.0.0.1:3306/bepow',
};

describe('validateConfig', () => {
  test('development defaults are usable and warn about the secret', () => {
    const { config, errors, warnings } = validateConfig({});
    expect(errors).toEqual([]);
    expect(warnings).toHaveLength(1);
    expect(config.production).toBe(false);
    expect(config.port).toBe(3100);
    expect(config.hmacSecret).toBe('dev-secret-change-me');
    expect(config.mysqlUrl).toBe('mysql://root:@127.0.0.1:3306/bepow');
  });

  test('production fails without a secret and a database URL', () => {
    const { errors } = validateConfig({ BEPOW_ENV: 'production' });
    expect(errors).toContain('BEPOW_HMAC_SECRET is required in production.');
    expect(errors).toContain('BEPOW_MYSQL_URL is required in production.');
  });

  test('production rejects a short secret', () => {
    const { errors } = validateConfig({ ...productionEnv, BEPOW_HMAC_SECRET: 'short' });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('at least 32');
  });

  test('production accepts an explicit secret and database URL', () => {
    const { config, errors, warnings } = validateConfig(productionEnv);
    expect(errors).toEqual([]);
    expect(warnings).toEqual([]);
    expect(config.production).toBe(true);
    expect(config.hmacSecret).toBe(productionEnv.BEPOW_HMAC_SECRET);
  });

  test('NODE_ENV=production also enables fail-closed validation', () => {
    const { errors } = validateConfig({ NODE_ENV: 'production' });
    expect(errors).toHaveLength(2);
  });

  test('numeric options are clamped', () => {
    const { config } = validateConfig({
      BEPOW_DIFFICULTY: '99',
      BEPOW_MAX_ATTEMPTS: '0',
      BEPOW_RATE_VISITOR_MAX: '0',
    });
    expect(config.difficulty).toBe(7);
    expect(config.maxAttempts).toBe(1);
    expect(config.rateLimit.visitorMax).toBe(1);
    expect(validateConfig({ BEPOW_MAX_IN_FLIGHT: '0' }).config.maxInFlight).toBe(1);
  });
});
