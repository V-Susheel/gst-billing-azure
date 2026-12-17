import { beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTVerifyGetKey, type KeyLike } from 'jose';
import { authenticate, AuthError, loadAuthConfig, type AuthConfig } from '../src/lib/auth';

const TENANT = '11111111-1111-1111-1111-111111111111';
const API = '22222222-2222-2222-2222-222222222222';
const OWNER = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const STRANGER = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

const config: AuthConfig = {
  tenantId: TENANT,
  apiClientId: API,
  requiredRole: 'Billing.User',
  allowedUserOids: new Set([OWNER]),
};

let tenantKey: KeyLike;
let otherKey: KeyLike;
let keys: JWTVerifyGetKey;

beforeAll(async () => {
  const pair = await generateKeyPair('RS256');
  tenantKey = pair.privateKey;
  otherKey = (await generateKeyPair('RS256')).privateKey;
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256' };
  keys = createLocalJWKSet({ keys: [jwk] });
});

function token(claims: Record<string, unknown> = {}, opts: { key?: KeyLike; iss?: string; aud?: string; exp?: string | number } = {}) {
  return new SignJWT({ oid: OWNER, roles: ['Billing.User'], name: 'Owner', preferred_username: 'owner@contoso.onmicrosoft.com', ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setIssuer(opts.iss ?? `https://login.microsoftonline.com/${TENANT}/v2.0`)
    .setAudience(opts.aud ?? API)
    .setIssuedAt()
    .setExpirationTime(opts.exp ?? '1h')
    .sign(opts.key ?? tenantKey);
}

async function expectAuthError(promise: Promise<unknown>, status: 401 | 403) {
  await expect(promise).rejects.toBeInstanceOf(AuthError);
  await promise.catch((e: AuthError) => expect(e.status).toBe(status));
}

describe('authenticate', () => {
  it('lets the owner in', async () => {
    const user = await authenticate(`Bearer ${await token()}`, config, keys);
    expect(user).toEqual({ oid: OWNER, name: 'Owner', username: 'owner@contoso.onmicrosoft.com' });
  });

  it('401 with no token', async () => {
    await expectAuthError(authenticate(undefined, config, keys), 401);
    await expectAuthError(authenticate('Basic abc', config, keys), 401);
  });

  it('401 for a token signed by someone else', async () => {
    await expectAuthError(authenticate(`Bearer ${await token({}, { key: otherKey })}`, config, keys), 401);
  });

  it('401 for a token from another tenant', async () => {
    const iss = 'https://login.microsoftonline.com/99999999-9999-9999-9999-999999999999/v2.0';
    await expectAuthError(authenticate(`Bearer ${await token({}, { iss })}`, config, keys), 401);
  });

  it('401 for a token meant for a different API', async () => {
    await expectAuthError(authenticate(`Bearer ${await token({}, { aud: 'some-other-api' })}`, config, keys), 401);
  });

  it('401 for an expired token', async () => {
    const past = Math.floor(Date.now() / 1000) - 3600;
    await expectAuthError(authenticate(`Bearer ${await token({}, { exp: past })}`, config, keys), 401);
  });

  it('403 without the Billing.User role', async () => {
    await expectAuthError(authenticate(`Bearer ${await token({ roles: [] })}`, config, keys), 403);
  });

  it('403 for a tenant user who is not on the allow-list', async () => {
    await expectAuthError(authenticate(`Bearer ${await token({ oid: STRANGER })}`, config, keys), 403);
  });
});

describe('loadAuthConfig', () => {
  it('reads and normalises settings', () => {
    const c = loadAuthConfig({ TENANT_ID: TENANT, API_CLIENT_ID: API, ALLOWED_USER_OIDS: ` ${OWNER.toUpperCase()} , ` });
    expect([...c.allowedUserOids]).toEqual([OWNER]);
    expect(c.requiredRole).toBe('Billing.User');
  });

  it('refuses to start without an allow-list', () => {
    expect(() => loadAuthConfig({ TENANT_ID: TENANT, API_CLIENT_ID: API, ALLOWED_USER_OIDS: ' , ' })).toThrow(/at least one/);
    expect(() => loadAuthConfig({ TENANT_ID: TENANT, API_CLIENT_ID: API })).toThrow(/ALLOWED_USER_OIDS/);
  });
});
