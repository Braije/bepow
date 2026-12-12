import { HttpError } from '../errors.js';
import { getForm, storeSubmission } from '../forms.js';
import { json } from '../http.js';
import { parseSubmission, payloadObject, buildForwardFormData } from '../payload.js';
import { redeemTicket } from '../ticket.js';

export async function handleSubmit(request) {
  const parsed = await parseSubmission(request);
  const { payload } = await redeemTicket(parsed.ticket, parsed.payloadHash);

  const form = await getForm(payload.fid);
  if (!form) throw new HttpError(400, 'INVALID_FORM', 'Unknown form.');

  const data = payloadObject(parsed.entries);
  let submissionId = null;

  if (form.strategy === 'forward') {
    if (!form.target_url) {
      throw new HttpError(500, 'FORM_MISCONFIGURED', 'target_url is missing for forward mode.');
    }
    const headers = { ...(form.forward_headers || {}) };
    let body;
    if (parsed.kind === 'json') {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(data);
    } else {
      body = buildForwardFormData(parsed.entries);
    }

    const upstream = await fetch(form.target_url, { method: 'POST', headers, body });

    if (form.respond_with === 'passthrough') {
      return new Response(upstream.body, {
        status: upstream.status,
        headers: {
          'content-type': upstream.headers.get('content-type') || 'application/octet-stream',
          'cache-control': 'no-store',
        },
      });
    }
    if (!upstream.ok) {
      throw new HttpError(502, 'FORWARD_FAILED', `Upstream endpoint returned ${upstream.status}.`);
    }
  } else {
    const stored = await storeSubmission(payload.fid, data);
    submissionId = stored.id;
  }

  const redirect = form.respond_with === 'redirect' && form.success_url
    ? new URL(form.success_url, request.url).toString()
    : null;
  if (redirect) return Response.redirect(redirect, 303);

  return json({
    ok: true,
    submission_id: submissionId,
    form_id: payload.fid,
    redirect: form.success_url || null,
  });
}
