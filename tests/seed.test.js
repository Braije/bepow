import { describe, expect, test } from 'bun:test';
import { issueSeed, verifySeed } from '../src/server/seed.js';
import { issueTicket } from '../src/server/ticket.js';
import { config } from '../src/server/config.js';
import { base64UrlEncode, hmacBase64Url } from '../src/server/crypto.js';

const now = Date.now();

function signed(payload) {
  const body = base64UrlEncode(JSON.stringify(payload));
  return `v1.${body}.${hmacBase64Url(config.hmacSecret, `v1.${body}`)}`;
}

describe('seed', () => {
  test('issues a signed, decodable seed', () => {
    const seed = issueSeed({ now });
    const payload = verifySeed(seed.token, { now });
    expect(payload.typ).toBe('seed');
    expect(payload.jti).toBe(seed.jti);
    expect(payload.iat).toBe(now);
    expect(payload.exp).toBe(now + config.sessionTtlMs);
  });

  test('rejects a tampered signature', () => {
    const { token } = issueSeed({ now });
    const index = Math.floor(token.length / 2);
    const replacement = token[index] === 'A' ? 'B' : 'A';
    const tampered = `${token.slice(0, index)}${replacement}${token.slice(index + 1)}`;
    expect(() => verifySeed(tampered, { now })).toThrow(/signature/i);
  });

  test('rejects malformed seeds', () => {
    for (const token of ['', 'v1', 'v2.abc.def', 'v1..sig', 'v1.body.', 'x'.repeat(2049)]) {
      expect(() => verifySeed(token, { now })).toThrow();
    }
  });

  test('rejects an expired seed', () => {
    const seed = issueSeed({ now });
    expect(() => verifySeed(seed.token, { now: seed.exp + 1 })).toThrow(/expired/i);
  });

  test('rejects a payload without the seed type', () => {
    const token = signed({ jti: 'a'.repeat(32), iat: now, exp: now + 1000 });
    expect(() => verifySeed(token, { now })).toThrow(/payload/i);
  });

  test('rejects a ticket used as a seed', () => {
    const ticket = issueTicket({
      sessionId: 'a'.repeat(32),
      formId: 'demo',
      challengeId: 'b'.repeat(32),
    });
    expect(() => verifySeed(ticket.token, { now })).toThrow(/payload/i);
  });
});
