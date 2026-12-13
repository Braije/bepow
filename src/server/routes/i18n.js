import { getCatalogEtag, getCatalogSource } from '../i18n.js';

export function handleLocale(request, locale) {
  const source = getCatalogSource(locale);
  if (!source) {
    return new Response('Not found', {
      status: 404,
      headers: {
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  }

  const etag = getCatalogEtag(locale);
  const headers = {
    'cache-control': 'no-cache',
    etag,
    'x-content-type-options': 'nosniff',
  };

  if (request.headers.get('if-none-match') === etag) {
    return new Response(null, { status: 304, headers });
  }

  return new Response(source, {
    headers: {
      ...headers,
      'content-type': 'application/json; charset=utf-8',
    },
  });
}
