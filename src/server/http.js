import { HttpError } from './errors.js';
import { inc } from './metrics.js';

export const HTML_CSP = "default-src 'self'; script-src 'self'; style-src 'self'; worker-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

export const JSON_BODY_LIMIT = 10 * 1024;
export const FORM_BODY_LIMIT = 64 * 1024;

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...headers,
    },
  });
}

export function assertBodySize(request, limit) {
  const raw = request.headers.get('content-length');
  if (!raw) return;
  const declared = Number(raw);
  if (Number.isFinite(declared) && declared > limit) {
    throw new HttpError(413, 'BODY_TOO_LARGE', 'Request body is too large.');
  }
}

export async function readJson(request, limit = JSON_BODY_LIMIT) {
  assertBodySize(request, limit);
  let text;
  try {
    text = await request.text();
  } catch {
    throw new HttpError(400, 'INVALID_JSON', 'Invalid JSON body.');
  }
  if (Buffer.byteLength(text, 'utf8') > limit) {
    throw new HttpError(413, 'BODY_TOO_LARGE', 'Request body is too large.');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'INVALID_JSON', 'Invalid JSON body.');
  }
}

export async function readJsonObject(request, limit = JSON_BODY_LIMIT) {
  const body = await readJson(request, limit);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'INVALID_JSON', 'Expected a JSON object.');
  }
  return body;
}

export function errorResponse(error) {
  const isHttp = error instanceof HttpError;
  const status = isHttp ? error.status : 500;
  const code = isHttp ? error.code : 'INTERNAL';
  const message = isHttp ? error.message : 'Internal error.';
  if (!isHttp) console.error('[bepow] unhandled error:', error);
  if (status >= 500) inc('http_errors');

  const headers = {};
  if (isHttp && status === 429 && Number.isFinite(Number(error.extra?.retry_after))) {
    headers['retry-after'] = String(Math.max(1, Math.trunc(Number(error.extra.retry_after))));
  }

  return json({ error: { code, message }, ...(isHttp ? error.extra : {}) }, status, headers);
}

export function parseCookies(request) {
  const header = request.headers.get('cookie') || '';
  const cookies = new Map();
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!name) continue;
    try {
      cookies.set(name, decodeURIComponent(value));
    } catch {
      cookies.set(name, value);
    }
  }
  return cookies;
}
