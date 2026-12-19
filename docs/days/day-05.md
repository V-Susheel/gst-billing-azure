# Day 5: The web page

**Date:** 2026-12-18

![Invoice editor (fictional data)](../images/web-editor.png)

## Goal

A web page the owner can use from any laptop, that feels like his Excel sheet: type the customer and items, see the totals, save, and download the PDF or Excel. Plus a public demo anyone can try without signing in.

## Done today

### The page (`app/`, React + Vite + TypeScript)

- **Invoice editor laid out like the sheet**: letterhead, Invoice/Quotation/Proforma title, Invoice/PO/DC numbers and dates, Billed to / Shipped to, the item grid (S.No … Total Amount), amount in words, bank details, and the tax summary down to Round-Off.
  - **Totals update while typing**, worked out by the same `money.ts` the API uses. The page imports `api/src/lib` directly (`@shared/*`), so the screen, the saved invoice, the Excel and the PDF can't disagree.
  - Long descriptions wrap and the row grows. HSN can be left blank. Disc% is a checkbox, as in the sheet.
  - **Customer picker**: type a name; picking one fills Billed to / Shipped to and chooses **CGST + SGST** (same state) or **IGST** (another state) from the state codes. It can be changed by hand. **+ New customer** adds one without leaving the invoice; the state comes from the GSTIN.
  - **Saved items** are suggested while typing a description; picking one fills HSN, rate and GST %.
  - Typing in the last row opens a new one, like moving down in Excel. Blank rows are ignored.
  - **Checks before saving** use the API's own rules (zod schema). Problems are shown in red next to the field and clear as soon as they're fixed. The browser's totals are never trusted: the API recalculates on save.
  - After saving: the number appears, the sheet locks, and **Download PDF / Download Excel / Copy as new / New invoice** are shown. Leaving with unsaved changes asks first.
- **Invoices page**: financial year, type and search (customer, number or amount), with **PDF** and **Excel** on every row. Clicking a number opens the invoice read-only; **Copy as new** starts a new invoice from it.
- **Sign-in** with Microsoft Entra ID (MSAL, redirect flow, session storage). Refused accounts get a plain message, such as "This Microsoft account is not allowed to use the billing app."
- **Database waking up**: when the paused SQL database is resuming, the API now answers `503` with `code: DB_WAKING` (instead of a 500), and the page shows "Waking up the database…" and retries by itself for up to two minutes.
- **Security headers** on the site (`staticwebapp.config.json`, written at build time): a Content-Security-Policy that only allows Microsoft sign-in and this environment's API, no framing, no referrer, HSTS, and `noindex` for the private site.

### Public demo (ADR 0005)

- `npm run build:demo` builds the same page with **no sign-in and no API**. Fictional firms, customers and two sample invoices live in the browser tab; saving works and numbers continue from 103. Refreshing starts over.
- **PDF and Excel are built in the browser** from the same layout code as the API (Day 3 and Day 4 kept it browser-safe for this). That code (about 600 KB gzipped) is only downloaded on the first click on Download.
- Terraform creates a **second free Static Web App** for it (`create_demo_site`, on by default for prod).

### API

- `GET /api/firms`, `GET /api/parties?q=`, `POST /api/parties`, `GET /api/items`. All go through the same sign-in checks. A duplicate GSTIN returns 409 with a readable message.
- `503 DB_WAKING` for a resuming database (error 40613 or a connection timeout).
- `dev_cors_origins` (Terraform) lets `http://localhost:5173` call the API while developing. Only localhost origins are accepted.

### Carried over from Day 4

- **No gap in the header** for a one-line address, in both the Excel and the PDF.
- **vitest 2 → 5** (and `@types/node` 20 → 22, matching the Node 22 runtime). `npm audit` is now clean including the test tools, not only with `--omit=dev`.
- **Lean deploys**: `api/scripts/publish-api.ps1` runs the tests, builds, removes the test tools, publishes with `--javascript` (nothing rebuilt), then restores them. `.funcignore` also skips `src/` and compiled tests.

### Tests

- API: 76 (6 new: database-waking detection and 503, safe error messages, customer validation, header without gaps in Excel and PDF).
- Web: 11 new (draft totals match the API's ₹24,697 sample, CGST/SGST vs IGST choice, blank rows ignored, field errors on the right field, item fill-in, demo numbering and duplicate GSTIN, wake-up retry with the token on every call, 400 field errors, database row mapping).
- New CI workflow `web-ci`: typecheck, tests, demo build and `npm audit` on every PR.
- Checked in a real browser: the demo page was driven end to end (empty save → errors, fill, item suggestion, save, PDF + Excel download, invoices list, new-customer dialog). The browser-made PDF is one page and identical to the server's.

![Invoices page (fictional data)](../images/web-invoices.png)

## Decisions

- **One source of truth for money.** The page imports the API's `money.ts`, `words.ts`, `validation.ts` and the Excel/PDF layouts instead of copying them. A Vite alias resolves their `zod`/`exceljs` imports to the page's own packages, so the API folder doesn't need installing to build the page.
- **Redirect sign-in, session storage.** Redirects can't be blocked like pop-ups, and closing the tab ends the session on a shared computer.
- **Demo as a build flag, not a separate app.** The demo is the real page with a different backend behind the same interface, so the resume link always shows the current version.
- **Plain CSS.** A small, readable stylesheet that looks like a spreadsheet, rather than a UI framework.

## Next (Day 6)

Quotation → Proforma → Invoice conversion, and editing or cancelling a saved invoice with its history (the `document_revisions` table from V002).
