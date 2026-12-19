import { describe, expect, it, vi } from 'vitest';
import type { InvocationContext } from '@azure/functions';
import { z } from 'zod';
import { HttpError, isDatabaseWaking, toResponse } from '../src/lib/http';

const ctx = { log: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as InvocationContext;

describe('error responses', () => {
  it('recognises a paused database, however mssql wraps the error', () => {
    expect(isDatabaseWaking({ number: 40613, message: 'x' })).toBe(true);
    expect(isDatabaseWaking({ name: 'ConnectionError', originalError: { message: "Database 'db' on server 's' is not currently available." } })).toBe(true);
    expect(isDatabaseWaking({ name: 'ConnectionError', code: 'ETIMEOUT' })).toBe(true);
    expect(isDatabaseWaking(new Error('Invalid column name'))).toBe(false);
    expect(isDatabaseWaking(undefined)).toBe(false);
  });

  it('asks the page to retry while the database wakes up', () => {
    const res = toResponse({ number: 40613 }, ctx);
    expect(res.status).toBe(503);
    expect(res.headers).toMatchObject({ 'Retry-After': '10' });
    expect(res.jsonBody).toMatchObject({ code: 'DB_WAKING' });
  });

  it('passes safe messages through and hides everything else', () => {
    expect(toResponse(new HttpError(409, 'A customer with this GSTIN already exists'), ctx)).toMatchObject({
      status: 409,
      jsonBody: { error: 'A customer with this GSTIN already exists' },
    });
    const zod = z.object({ name: z.string() }).safeParse({});
    expect(toResponse(zod.error, ctx)).toMatchObject({ status: 400, jsonBody: { fields: [{ path: 'name' }] } });
    const res = toResponse(new Error('connection string with secrets'), ctx);
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.jsonBody)).not.toContain('secrets');
  });
});
