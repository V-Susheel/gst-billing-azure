# app

The web page: React + Vite + TypeScript, hosted on Azure Static Web Apps (Free).

- **Invoice editor** laid out like the Excel sheet, with totals worked out live while typing
  (the same `money.ts` the API uses, so the page and the saved invoice always agree).
- **Invoices list**: search by customer, number or amount; open, download PDF or Excel.
- **Sign-in** with Microsoft Entra ID (MSAL, redirect flow). Only allow-listed accounts get in (ADR 0004).
- **Demo mode** (`--mode demo`): no sign-in, no API, fictional data in the browser; Excel and PDF
  files are built in the browser from the same layout code (ADR 0005).

Shared code: `@shared/*` is `api/src/lib/*` (maths, validation, Excel and PDF layouts).

```bash
npm ci
npm run dev:demo      # http://localhost:5173 with sample data, no Azure needed
npm run dev           # against the real API: needs .env.development.local (see .env.example)
                      # and dev_cors_origins = ["http://localhost:5173"] in terraform.tfvars
npm test
npm run build         # production build -> dist/ (needs .env.production.local)
npm run build:demo    # public demo build -> dist/
```

`scripts/write-swa-config.mjs` writes `dist/staticwebapp.config.json` with page routing and
security headers (a Content-Security-Policy that only allows Microsoft sign-in and this
environment's API).
