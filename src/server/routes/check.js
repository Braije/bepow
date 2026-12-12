import { json, readJson } from '../http.js';
import { verifyTicket } from '../ticket.js';

export async function handleCheck(request) {
  const body = await readJson(request);
  const { ticket, form_id: formId = null, payload_hash: payloadHash = null } = body;
  const { payload, row } = await verifyTicket(ticket, { formId, payloadHash });
  return json({
    valid: true,
    form_id: payload.fid,
    expires_at: Number(row.expires_at),
    consumed: false,
  });
}
