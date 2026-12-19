/**
 * Build-time settings (Vite env). Live builds need the Entra IDs and the API address;
 * the public demo build (`--mode demo`) needs nothing and never calls the API.
 */
const env = import.meta.env;

export const DEMO = env.VITE_DEMO === 'true';

export interface LiveConfig {
  tenantId: string;
  spaClientId: string;
  apiClientId: string;
  apiBaseUrl: string;
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function liveConfig(): LiveConfig {
  const cfg = {
    tenantId: String(env.VITE_TENANT_ID ?? '').trim(),
    spaClientId: String(env.VITE_SPA_CLIENT_ID ?? '').trim(),
    apiClientId: String(env.VITE_API_CLIENT_ID ?? '').trim(),
    apiBaseUrl: String(env.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, ''),
  };
  const bad = (['tenantId', 'spaClientId', 'apiClientId'] as const).filter((k) => !GUID.test(cfg[k]));
  if (bad.length || !/^https:\/\/[^/]+\/api$/.test(cfg.apiBaseUrl)) {
    throw new Error(
      `The web page is missing its settings (${[...bad, ...(cfg.apiBaseUrl ? [] : ['apiBaseUrl'])].join(', ') || 'apiBaseUrl'}). ` +
        'Create app/.env.production.local from app/.env.example and build again.',
    );
  }
  return cfg;
}

/** The delegated permission the web page asks for (identity.tf: Invoices.ReadWrite). */
export const apiScope = (cfg: LiveConfig) => `api://${cfg.apiClientId}/Invoices.ReadWrite`;
