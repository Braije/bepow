import { TICKET_FIELD_RE } from '../shared/protocol.js';
import { sha256Hex } from './crypto.js';
import { HttpError } from './errors.js';

export async function parseSubmission(request) {
  const contentType = request.headers.get('content-type') || '';
  let kind = 'form';
  let allEntries = [];

  if (contentType.includes('application/json')) {
    let raw;
    try {
      raw = await request.json();
    } catch {
      throw new HttpError(400, 'INVALID_JSON', 'Invalid JSON body.');
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new HttpError(400, 'INVALID_PAYLOAD', 'Expected a JSON object.');
    }
    kind = 'json';
    allEntries = Object.entries(raw).map(([name, value]) => [
      name,
      typeof value === 'string' ? value : JSON.stringify(value),
    ]);
  } else {
    let formData;
    try {
      formData = await request.formData();
    } catch {
      throw new HttpError(400, 'INVALID_PAYLOAD', 'Unreadable form body.');
    }
    allEntries = [...formData.entries()];
  }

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
  return { kind, entries, allEntries, ticket, payloadHash };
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

export function payloadObject(entries) {
  const data = {};
  const files = [];
  for (const [name, value] of entries) {
    if (typeof value === 'string') {
      if (name in data) {
        data[name] = Array.isArray(data[name]) ? [...data[name], value] : [data[name], value];
      } else {
        data[name] = value;
      }
    } else {
      files.push({ field: name, filename: value.name, type: value.type, size: value.size });
    }
  }
  if (files.length) data._files = files;
  return data;
}

export function buildForwardFormData(entries) {
  const formData = new FormData();
  for (const [name, value] of entries) formData.append(name, value);
  return formData;
}
