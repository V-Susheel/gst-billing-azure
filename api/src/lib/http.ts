import type { HttpRequest, HttpResponseInit, InvocationContext } from '@azure/functions';
import { ZodError } from 'zod';
import { authenticate, AuthError, loadAuthConfig, type AuthConfig, type Principal } from './auth';

type Handler = (req: HttpRequest, ctx: InvocationContext, user: Principal) => Promise<HttpResponseInit>;

let config: AuthConfig | undefined;

/** Wraps a handler so it runs only for an allowed, signed-in user, and maps errors to safe responses. */
export function secured(handler: Handler) {
  return async (req: HttpRequest, ctx: InvocationContext): Promise<HttpResponseInit> => {
    try {
      config ??= loadAuthConfig();
      const user = await authenticate(req.headers.get('authorization'), config);
      return await handler(req, ctx, user);
    } catch (err) {
      return toResponse(err, ctx);
    }
  };
}

/** An error with a message that is safe to show, e.g. 409 for a duplicate GSTIN. */
export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/**
 * True when Azure SQL is paused and resuming (error 40613) or the connection timed out while
 * it resumes. The free-offer database pauses when idle; the first request of the day hits this.
 */
export function isDatabaseWaking(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e && typeof e === 'object' && depth < 4; depth++) {
    const o = e as { number?: number; code?: string; name?: string; message?: string; originalError?: unknown; cause?: unknown };
    if (o.number === 40613 || /not currently available/i.test(o.message ?? '')) return true;
    if (o.name === 'ConnectionError' && o.code === 'ETIMEOUT') return true;
    e = o.originalError ?? o.cause;
  }
  return false;
}

export function toResponse(err: unknown, ctx: InvocationContext): HttpResponseInit {
  if (isDatabaseWaking(err)) {
    ctx.log('Database is resuming from pause; asked the client to retry');
    return {
      status: 503,
      headers: { 'Retry-After': '10' },
      jsonBody: { error: 'The database is waking up. Please wait a moment.', code: 'DB_WAKING' },
    };
  }
  if (err instanceof HttpError) {
    return { status: err.status, jsonBody: { error: err.message } };
  }
  if (err instanceof AuthError) {
    if (err.status === 403) ctx.warn(`Blocked: ${err.message}`);
    return { status: err.status, jsonBody: { error: err.message } };
  }
  if (err instanceof ZodError) {
    return {
      status: 400,
      jsonBody: {
        error: 'Please check the highlighted fields',
        fields: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      },
    };
  }
  if (err instanceof RangeError) {
    return { status: 400, jsonBody: { error: err.message } };
  }
  ctx.error(err);
  return { status: 500, jsonBody: { error: 'Something went wrong. Please try again.' } };
}
