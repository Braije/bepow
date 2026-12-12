import { sql, parseJson } from './db.js';

export async function getForm(formId) {
  if (typeof formId !== 'string') return null;
  const rows = await sql`SELECT * FROM bepow_forms WHERE form_id = ${formId} LIMIT 1`;
  const row = rows[0];
  if (!row) return null;
  return {
    ...row,
    forward_headers: parseJson(row.forward_headers),
    options: parseJson(row.options),
  };
}

export async function storeSubmission(formId, payload) {
  const now = Date.now();
  const result = await sql`INSERT INTO bepow_submissions (created_at, form_id, payload)
                           VALUES (${now}, ${formId}, ${JSON.stringify(payload)})`;
  const id = Number(
    result?.insertId
    ?? result?.lastInsertRowid
    ?? (Array.isArray(result) ? result[0]?.insertId : 0)
    ?? 0,
  );
  return { id, createdAt: now };
}
