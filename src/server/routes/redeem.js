import { json, readJsonObject } from '../http.js';
import { redeemTicket } from '../ticket.js';
import { resolveIpHash } from '../visitor.js';
import { enforceRateLimit } from '../limits.js';
import { inc } from '../metrics.js';
import { schedulePurge } from '../purge.js';

export async function handleRedeem(request, server) {
  enforceRateLimit('redeem', { ipHash: resolveIpHash(request, server) });
  const body = await readJsonObject(request);

  const { ticket, payload_hash: payloadHash = null } = body;
  const result = await redeemTicket(ticket, payloadHash);
  inc('tickets_redeemed');
  schedulePurge();

  return json({
    ok: true,
    form_id: result.payload.fid,
    consumed_at: result.consumedAt,
  });
}
