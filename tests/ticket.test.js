import { describe, expect, test } from 'bun:test';
import { decodeTicket, issueTicket } from '../src/server/ticket.js';
import { config } from '../src/server/config.js';
import { base64UrlEncode, hmacBase64Url } from '../src/server/crypto.js';

const now = Date.now();

function signed(payload) {
  const body = base64UrlEncode(JSON.stringify(payload));
  return `v1.${body}.${hmacBase64Url(config.hmacSecret, `v1.${body}`)}`;
}

describe('ticket', () => {
  test('issues a signed, decodable token', () => {
    const { token, payload } = issueTicket({
      sessionId: 'a'.repeat(32),
      formId: 'demo',
      challengeId: 'b'.repeat(32),
    });
    expect(decodeTicket(token, { now })).toEqual(payload);
  });

  test('rejects a tampered signature', () => {
    const { token } = issueTicket({
      sessionId: 'a'.repeat(32),
      formId: 'demo',
      challengeId: 'b'.repeat(32),
    });
    const index = Math.floor(token.length / 2);
    const replacement = token[index] === 'A' ? 'B' : 'A';
    const tampered = `${token.slice(0, index)}${replacement}${token.slice(index + 1)}`;
    expect(() => decodeTicket(tampered, { now })).toThrow(/signature/i);
  });

  test('rejects malformed tokens', () => {
    for (const token of ['', 'v1', 'v2.abc.def', 'v1..sig', 'v1.body.', 'x'.repeat(2049)]) {
      expect(() => decodeTicket(token, { now })).toThrow();
    }
  });

  test('rejects an expired token', () => {
    const token = signed({
      jti: 'a'.repeat(32),
      sid: 'b'.repeat(32),
      fid: 'demo',
      cid: 'c'.repeat(32),
      iat: now - 2000,
      exp: now - 1000,
    });
    expect(() => decodeTicket(token, { now })).toThrow(/expired/i);
  });

  test('rejects a payload without the required fields', () => {
    const token = signed({ jti: 'a'.repeat(32), exp: now + 1000 });
    expect(() => decodeTicket(token, { now })).toThrow(/payload/i);
  });
});
