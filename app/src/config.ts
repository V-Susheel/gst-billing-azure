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

function checked(raw: Record<string, unknown>): LiveConfig {
  const cfg = {
    tenantId: String(raw.tenantId ?? '').trim(),
    spaClientId: String(raw.spaClientId ?? '').trim(),
    apiClientId: String(raw.apiClientId ?? '').trim(),
    apiBaseUrl: String(raw.apiBaseUrl ?? '').trim().replace(/\/+$/, ''),
  };
  const bad = (['tenantId', 'spaClientId', 'apiClientId'] as const).filter((k) => !GUID.test(cfg[k]));
  if (!/^https:\/\/[^/]+\/api$/.test(cfg.apiBaseUrl)) bad.push('apiBaseUrl' as never);
  if (bad.length) {
    throw new Error(
      `The web page is missing its settings (${bad.join(', ')}). ` +
        'Deploy it with config.json (the pipeline writes it), or build with app/.env.production.local.',
    );
  }
  return cfg;
}

/**
 * The live settings. The deploy pipeline builds the page once and writes /config.json for each
 * environment (test, production), so the same build can be promoted. A local build falls back
 * to the values baked in from app/.env.production.local.
 */
export async function loadLiveConfig(): Promise<LiveConfig> {
  const baked: Record<string, unknown> = {
    tenantId: env.VITE_TENANT_ID,
    spaClientId: env.VITE_SPA_CLIENT_ID,
    apiClientId: env.VITE_API_CLIENT_ID,
    apiBaseUrl: env.VITE_API_BASE_URL,
  };
  try {
    const res = await fetch('/config.json', { cache: 'no-store' });
    if (res.ok && (res.headers.get('content-type') ?? '').includes('json')) return checked({ ...baked, ...(await res.json()) });
  } catch {
    // No config.json (local development): use the baked values.
  }
  return checked(baked);
}

/** The delegated permission the web page asks for (identity.tf: Invoices.ReadWrite). */
export const apiScope = (cfg: LiveConfig) => `api://${cfg.apiClientId}/Invoices.ReadWrite`;
