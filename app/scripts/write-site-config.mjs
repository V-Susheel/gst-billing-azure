// Writes the per-environment files of the web page into a built folder:
//   config.json                 sign-in IDs and API address, read by the page when it loads
//   staticwebapp.config.json    page routing and security headers (CSP allows only this API)
//
// The deploy pipeline runs this for each environment on the same build, so what was tested is
// exactly what goes to production. Values come from environment variables (SITE_TENANT_ID,
// SITE_SPA_CLIENT_ID, SITE_API_CLIENT_ID, SITE_API_BASE_URL), or the VITE_* names, or
// app/.env.production.local for a build on your PC.
//
//   node scripts/write-site-config.mjs                 live build in ./dist
//   node scripts/write-site-config.mjs --dir web       another folder
//   node scripts/write-site-config.mjs --demo          public demo (no API, no sign-in)
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const demo = args.includes('--demo');
const dir = args.includes('--dir') ? args[args.indexOf('--dir') + 1] : 'dist';
if (!existsSync(join(dir, 'index.html'))) throw new Error(`${dir}/index.html not found: build the page first`);

function fromEnvFile(name) {
  const file = ['.env.production.local', '.env.production', '.env.local'].find((f) => existsSync(f));
  return file ? new RegExp(`^VITE_${name}=(\\S+)`, 'm').exec(readFileSync(file, 'utf8'))?.[1] : undefined;
}
const value = (name) => process.env[`SITE_${name}`] || process.env[`VITE_${name}`] || fromEnvFile(name);

let api = null;
if (!demo) {
  const config = {
    tenantId: value('TENANT_ID'),
    spaClientId: value('SPA_CLIENT_ID'),
    apiClientId: value('API_CLIENT_ID'),
    apiBaseUrl: value('API_BASE_URL'),
  };
  const missing = Object.entries(config).filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) throw new Error(`Missing settings: ${missing.join(', ')} (see app/.env.example)`);
  api = new URL(config.apiBaseUrl).origin;
  writeFileSync(join(dir, 'config.json'), JSON.stringify(config, null, 2));
}

const login = 'https://login.microsoftonline.com';
const csp = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'", // React sets textarea heights inline
  "img-src 'self' data:",
  "font-src 'self'",
  `connect-src 'self'${demo ? '' : ` ${api} ${login}`}`,
  `frame-src ${demo ? "'none'" : login}`, // MSAL renews tokens in a hidden frame when needed
  "frame-ancestors 'none'",
  "base-uri 'self'",
  `form-action 'self'${demo ? '' : ` ${login}`}`,
  "object-src 'none'",
].join('; ');

const swa = {
  navigationFallback: { rewrite: '/index.html', exclude: ['/assets/*', '/favicon.svg', '/config.json'] },
  globalHeaders: {
    'Content-Security-Policy': csp,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Strict-Transport-Security': 'max-age=31536000',
    ...(demo ? {} : { 'X-Robots-Tag': 'noindex, nofollow' }), // the private app shouldn't appear in search results
  },
  routes: [
    { route: '/index.html', headers: { 'Cache-Control': 'no-cache' } },
    { route: '/config.json', headers: { 'Cache-Control': 'no-cache' } },
  ],
};
writeFileSync(join(dir, 'staticwebapp.config.json'), JSON.stringify(swa, null, 2));
console.log(`Wrote ${demo ? '' : 'config.json and '}staticwebapp.config.json to ${dir} (${demo ? 'demo' : `API ${api}`})`);
