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

export function toResponse(err: unknown, ctx: InvocationContext): HttpResponseInit {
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
