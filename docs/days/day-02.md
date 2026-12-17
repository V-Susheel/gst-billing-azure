# Day 2: API, GST maths, and owner-only access

**Date:** 2026-12-16

## What changed from Day 1

Reviewing the design with the real Excel invoice changed two things:

- **Web page, not a phone app.** The invoice is a wide table (S.No, Description, HSN, Qty, Rate, Amount, Disc%, Gross, GST, GST Amt, Total). It needs a laptop screen and must look like the Excel sheet the owner already knows.
- **The owner decides, the app doesn't guess.** HSN is typed (and can be blank), descriptions can be very long, the Disc% column is optional per invoice, and GST vs IGST is a switch on the invoice. `V002` migration adds these.

## Done today

- **ADR 0004 – only the owner can sign in.** Static Web Apps Free can't link a separate Function App, and its managed functions have no managed identity or timer triggers. So the API is a standalone **Flex Consumption** Function App that validates Entra ID tokens itself: signature, tenant, audience, expiry, `Billing.User` role, and an object-ID allow-list. Single-tenant app registrations with assignment required; MFA via tenant security defaults.
- **`V002__invoice_layout_and_revisions.sql`**: optional HSN, 2,000-character descriptions, free-text billed-to/shipped-to, `show_discount`, `tax_mode` with a CHECK that stored tax matches the mode, and a `document_revisions` table so edits never lose the earlier version.
- **`db/grants.sql`**: the Function App's managed identity gets read/write/execute only, and can't alter the schema or delete revision history.
- **API (TypeScript, Azure Functions v4)**
  - `money.ts`: all arithmetic in integer paise. Same formulas as the Excel template; odd paisa of GST goes to CGST so CGST + SGST always equals the total.
  - `words.ts`: amount in words with lakh/crore, replacing the VBA `rup()` function.
  - `auth.ts`: token validation with `jose`.
  - `POST /api/documents` saves and numbers an invoice in one transaction; totals are recomputed on the server, never trusted from the browser. `GET /api/documents` (search) and `GET /api/documents/{id}`.
- **46 unit tests**, including the sample invoice from the design (₹24,697.40 → round-off ₹24,697), odd-paisa splits, fractional quantities, and every way a token can be rejected (wrong key, wrong tenant, wrong audience, expired, missing role, not on the allow-list).
- **Terraform**: Flex Consumption Function App with managed identity, CORS locked to the Static Web App, Application Insights with a daily log cap, Entra app registrations, role assignments for the allowed users only.
- **CI**: `api-ci` runs typecheck, tests and `npm audit` on every push.

## Lessons

- Check plan limits before designing around a feature: "Static Web Apps has built-in auth and APIs" is true, but the useful parts (linked backends, custom auth) are Standard-only.
- Money in integer paise from day one. Floats are fine until the first invoice that's off by ₹0.01.

## Next (Day 3)

Excel generation from the invoice template with ExcelJS (A4, fit to one page, fixed print area), stored in Blob Storage.
