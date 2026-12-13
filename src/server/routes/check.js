import { json, readJsonObject } from '../http.js';
import { verifyTicket } from '../ticket.js';
import { resolveIpHash } from '../visitor.js';
import { enforceRateLimit } from '../limits.js';
import { inc } from '../metrics.js';

export async function handleCheck(request, server) {
  enforceRateLimit('check', { ipHash: resolveIpHash(request, server) });
  const body = await readJsonObject(request);

  const { ticket, form_id: formId = null, payload_hash: payloadHash = null } = body;
  const { payload, row } = await verifyTicket(ticket, { formId, payloadHash });
  inc('tickets_checked');

  return json({
    valid: true,
    form_id: payload.fid,
    expires_at: Number(row.expires_at),
    consumed: false,
  });
}
