import { HttpError } from './errors.js';

export const HTML_CSP = "default-src 'self'; script-src 'self'; style-src 'self'; worker-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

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

export async function readJson(request) {
  try {
    return await request.json();
  } catch {
    throw new HttpError(400, 'INVALID_JSON', 'Invalid JSON body.');
  }
}

export function errorResponse(error) {
  const isHttp = error instanceof HttpError;
  const status = isHttp ? error.status : 500;
  const code = isHttp ? error.code : 'INTERNAL';
  const message = isHttp ? error.message : 'Internal error.';
  if (!isHttp) console.error('[bepow] unhandled error:', error);
  return json({ error: { code, message }, ...(isHttp ? error.extra : {}) }, status);
}

export function parseCookies(request) {
  const header = request.headers.get('cookie') || '';
  const cookies = new Map();
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (name) cookies.set(name, decodeURIComponent(value));
  }
  return cookies;
}
