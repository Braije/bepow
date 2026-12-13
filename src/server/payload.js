import { TICKET_FIELD_RE } from '../shared/protocol.js';
import { sha256Hex } from './crypto.js';
import { HttpError } from './errors.js';
import { FORM_BODY_LIMIT, assertBodySize } from './http.js';

export async function parseSubmission(request) {
  assertBodySize(request, FORM_BODY_LIMIT);
  let formData;
  try {
    formData = await request.formData();
  } catch {
    throw new HttpError(400, 'INVALID_PAYLOAD', 'Unreadable form body.');
  }
  const allEntries = [...formData.entries()];

  const ticketEntries = allEntries.filter(([name]) => TICKET_FIELD_RE.test(name));
  if (ticketEntries.length !== 1) {
    throw new HttpError(400, 'TICKET_FIELD_MISSING', 'Missing or ambiguous token field.');
  }
  const ticket = String(ticketEntries[0][1] || '');
  if (!ticket.startsWith('v1.')) {
    throw new HttpError(400, 'TICKET_FIELD_MISSING', 'Missing token.');
  }

  const entries = allEntries.filter(([name]) => !TICKET_FIELD_RE.test(name));
  const payloadHash = sha256Hex(canonicalPayload(entries));
  return { entries, allEntries, ticket, payloadHash };
}

export function canonicalPayload(entries) {
  return entries
    .map(([name, value]) => [
      name,
      typeof value === 'string' ? value : `file:${value.name}:${value.size}:${value.type}`,
    ])
    .sort((a, b) => {
      if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1;
      return a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0;
    })
    .map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`)
    .join('&');
}
