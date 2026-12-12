import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export function randomHex(bytes = 16) {
  return randomBytes(bytes).toString('hex');
}

export function sha256Hex(input) {
  return new Bun.CryptoHasher('sha256').update(input).digest('hex');
}

export function hmacHex(secret, input) {
  return createHmac('sha256', secret).update(input).digest('hex');
}

export function hmacBase64Url(secret, input) {
  return createHmac('sha256', secret).update(input).digest('base64url');
}

export function base64UrlEncode(text) {
  return Buffer.from(text, 'utf8').toString('base64url');
}

export function base64UrlDecode(text) {
  return Buffer.from(text, 'base64url').toString('utf8');
}

export function safeEqual(left, right) {
  const a = Buffer.from(String(left), 'utf8');
  const b = Buffer.from(String(right), 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}
