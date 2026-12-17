import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from 'jose';

/**
 * Only the business owner (and the admin) may use the API. See ADR 0004.
 * A request passes only if the bearer token:
 *   1. is signed by our Entra tenant's keys,
 *   2. was issued by our tenant for our API (issuer + audience),
 *   3. is not expired,
 *   4. carries the required app role, and
 *   5. belongs to a user on the allow-list.
 */

export interface AuthConfig {
  tenantId: string;
  apiClientId: string;
  requiredRole: string;
  allowedUserOids: ReadonlySet<string>;
}

export interface Principal {
  oid: string;
  name: string;
  username: string;
}

export class AuthError extends Error {
  constructor(
    readonly status: 401 | 403,
    message: string,
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

export function loadAuthConfig(env: NodeJS.ProcessEnv = process.env): AuthConfig {
  const required = (key: string): string => {
    const v = env[key]?.trim();
    if (!v) throw new Error(`Missing app setting ${key}`);
    return v;
  };
  const oids = required('ALLOWED_USER_OIDS')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (oids.length === 0) throw new Error('ALLOWED_USER_OIDS must list at least one user');
  return {
    tenantId: required('TENANT_ID'),
    apiClientId: required('API_CLIENT_ID'),
    requiredRole: env.REQUIRED_ROLE?.trim() || 'Billing.User',
    allowedUserOids: new Set(oids),
  };
}

let remoteKeys: { tenantId: string; jwks: JWTVerifyGetKey } | undefined;

/** Signing keys published by Entra for the tenant; cached and refreshed by jose. */
export function tenantKeys(tenantId: string): JWTVerifyGetKey {
  if (!remoteKeys || remoteKeys.tenantId !== tenantId) {
    remoteKeys = {
      tenantId,
      jwks: createRemoteJWKSet(new URL(`https://login.microsoftonline.com/${tenantId}/discovery/v2.0/keys`)),
    };
  }
  return remoteKeys.jwks;
}

export async function authenticate(
  authorizationHeader: string | null | undefined,
  config: AuthConfig,
  keys: JWTVerifyGetKey = tenantKeys(config.tenantId),
): Promise<Principal> {
  const match = /^Bearer\s+(.+)$/i.exec(authorizationHeader ?? '');
  if (!match?.[1]) throw new AuthError(401, 'Sign in required');

  let payload;
  try {
    ({ payload } = await jwtVerify(match[1], keys, {
      issuer: `https://login.microsoftonline.com/${config.tenantId}/v2.0`,
      audience: config.apiClientId,
      algorithms: ['RS256'],
      clockTolerance: 60,
    }));
  } catch (err) {
    if (err instanceof errors.JWTExpired) throw new AuthError(401, 'Session expired, sign in again');
    throw new AuthError(401, 'Invalid sign-in token');
  }

  const roles = Array.isArray(payload.roles) ? (payload.roles as unknown[]) : [];
  if (!roles.includes(config.requiredRole)) {
    throw new AuthError(403, 'This account is not allowed to use the billing app');
  }

  const oid = typeof payload.oid === 'string' ? payload.oid.toLowerCase() : '';
  if (!oid || !config.allowedUserOids.has(oid)) {
    throw new AuthError(403, 'This account is not allowed to use the billing app');
  }

  return {
    oid,
    name: typeof payload.name === 'string' ? payload.name : 'Unknown',
    username: typeof payload.preferred_username === 'string' ? payload.preferred_username : '',
  };
}
