// Writes dist/staticwebapp.config.json for Azure Static Web Apps: page routing and security
// headers. The Content-Security-Policy allows the page to talk only to Microsoft sign-in and
// this environment's API (the demo build talks to nothing).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const demo = process.argv.includes('--demo');

function apiOrigin() {
  if (demo) return null;
  const file = ['.env.production.local', '.env.production', '.env.local'].find((f) => existsSync(f));
  const fromFile = file ? /^VITE_API_BASE_URL=(\S+)/m.exec(readFileSync(file, 'utf8'))?.[1] : undefined;
  const url = process.env.VITE_API_BASE_URL ?? fromFile;
  if (!url) throw new Error('VITE_API_BASE_URL is not set (see app/.env.example)');
  return new URL(url).origin;
}

const api = apiOrigin();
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

const config = {
  navigationFallback: { rewrite: '/index.html', exclude: ['/assets/*', '/favicon.svg'] },
  globalHeaders: {
    'Content-Security-Policy': csp,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Strict-Transport-Security': 'max-age=31536000',
    ...(demo ? {} : { 'X-Robots-Tag': 'noindex, nofollow' }), // the private app shouldn't appear in search results
  },
  routes: [{ route: '/index.html', headers: { 'Cache-Control': 'no-cache' } }],
};

writeFileSync('dist/staticwebapp.config.json', JSON.stringify(config, null, 2));
console.log(`Wrote dist/staticwebapp.config.json (${demo ? 'demo' : `API ${api}`})`);
