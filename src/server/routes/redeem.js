import { json, readJson } from '../http.js';
import { redeemTicket } from '../ticket.js';

export async function handleRedeem(request) {
  const body = await readJson(request);
  const { ticket, payload_hash: payloadHash = null } = body;
  const result = await redeemTicket(ticket, payloadHash);
  return json({
    ok: true,
    form_id: result.payload.fid,
    consumed_at: result.consumedAt,
  });
}
