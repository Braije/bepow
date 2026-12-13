import { describe, expect, test } from 'bun:test';
import { canonicalPayload, parseSubmission } from '../src/server/payload.js';
import { FORM_BODY_LIMIT, assertBodySize } from '../src/server/http.js';
import { HttpError } from '../src/server/errors.js';

describe('canonicalPayload', () => {
  test('sorts by name then value and encodes both', () => {
    expect(canonicalPayload([
      ['b', '2'],
      ['a', '1'],
      ['a', '0'],
      ['x y', 'a=b&c'],
    ])).toBe('a=0&a=1&b=2&x%20y=a%3Db%26c');
  });

  test('describes files without reading their content', () => {
    const file = new File(['abc'], 'a.txt', { type: '' });
    expect(canonicalPayload([['upload', file]]))
      .toBe('upload=file%3Aa.txt%3A3%3A');
  });
});

describe('parseSubmission', () => {
  test('extracts the token and hashes the remaining payload', async () => {
    const form = new FormData();
    form.append('name', 'Ada');
    form.append('bepow_abcdef1234', 'v1.payload.signature');
    form.append('message', 'hello');

    const request = new Request('http://localhost/demo/submit', { method: 'POST', body: form });
    const parsed = await parseSubmission(request);

    expect(parsed.ticket).toBe('v1.payload.signature');
    expect(parsed.entries).toEqual([['name', 'Ada'], ['message', 'hello']]);
    expect(parsed.payloadHash).toMatch(/^[a-f0-9]{64}$/);
  });

  test('rejects a missing token field', async () => {
    const form = new FormData();
    form.append('name', 'Ada');
    const request = new Request('http://localhost/demo/submit', { method: 'POST', body: form });

    try {
      await parseSubmission(request);
      throw new Error('expected a rejection');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpError);
      expect(error.code).toBe('TICKET_FIELD_MISSING');
    }
  });
});

describe('assertBodySize', () => {
  test('rejects a declared body above the limit', () => {
    const request = { headers: new Headers({ 'content-length': String(FORM_BODY_LIMIT + 1) }) };
    expect(() => assertBodySize(request, FORM_BODY_LIMIT)).toThrow(HttpError);
  });

  test('accepts a declared body at the limit', () => {
    const request = { headers: new Headers({ 'content-length': String(FORM_BODY_LIMIT) }) };
    expect(() => assertBodySize(request, FORM_BODY_LIMIT)).not.toThrow();
  });
});
