import { HttpError } from '../errors.js';
import { storeSubmission } from '../forms.js';
import { HTML_CSP } from '../http.js';
import { parseSubmission, payloadObject } from '../payload.js';
import { redeemTicket } from '../ticket.js';

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[character]));
}

function errorPage(message) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Validation failed — be-pow</title>
  <link rel="stylesheet" href="/static/demo.css">
</head>
<body class="demo-page">
  <main class="demo-shell">
    <header class="demo-head">
      <p class="demo-kicker">be-pow</p>
      <h1>Validation failed</h1>
    </header>
    <section class="demo-card">
      <p>${escapeHtml(message)}</p>
      <p><a class="demo-link" href="/demo">Back to the demo</a></p>
    </section>
  </main>
</body>
</html>`;
}

export async function handleDemoSubmit(request) {
  try {
    const parsed = await parseSubmission(request);
    const { payload } = await redeemTicket(parsed.ticket, parsed.payloadHash);
    await storeSubmission(payload.fid, payloadObject(parsed.entries));
    return new Response(null, {
      status: 303,
      headers: { location: '/demo?ok=1' },
    });
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500;
    const message = error instanceof HttpError ? error.message : 'Internal error.';
    if (!(error instanceof HttpError)) console.error('[bepow] demo submit error:', error);
    return new Response(errorPage(message), {
      status,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'content-security-policy': HTML_CSP,
        'x-content-type-options': 'nosniff',
      },
    });
  }
}
