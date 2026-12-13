import { describe, expect, test } from 'bun:test';
import { createHash, createHmac } from 'node:crypto';
import {
  base64UrlDecode,
  base64UrlEncode,
  hmacHex,
  safeEqual,
  sha256Hex,
} from '../src/server/crypto.js';

describe('crypto', () => {
  test('sha256Hex matches node:crypto for UTF-8 inputs', () => {
    for (const input of ['', 'abc', 'héllo', 'x'.repeat(4096)]) {
      expect(sha256Hex(input)).toBe(createHash('sha256').update(input).digest('hex'));
    }
  });

  test('hmacHex matches node:crypto', () => {
    expect(hmacHex('secret', 'message'))
      .toBe(createHmac('sha256', 'secret').update('message').digest('hex'));
  });

  test('base64url round-trips UTF-8', () => {
    const text = 'é"\\{}';
    expect(base64UrlDecode(base64UrlEncode(text))).toBe(text);
  });

  test('safeEqual compares equal and different buffers', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});
