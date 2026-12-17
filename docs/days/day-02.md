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

## What broke during deployment (and the fixes)

Unit tests were green; the first real deployment still hit five problems. Each one is now fixed in code so it can't come back.

| Symptom | Cause | Fix |
|---|---|---|
| CI failed on `npm audit` | New high-severity advisories in `tedious` (via `mssql`) and `zod` | Upgraded to `mssql` 12 and `zod` 4; all 46 tests still pass |
| Plan kept showing `GP_S_Gen5` -> `GP_S_Gen5_2` on the SQL database | Azure stores the SKU name and capacity separately | Use `name = "GP_S_Gen5"` + `capacity = 2` |
| Function host "unhealthy", storage 403 `AuthenticationFailed` | The provider added a key-based `AzureWebJobsStorage` setting at creation; keys are disabled on the account | Removed it so the host uses its managed identity (`AzureWebJobsStorage__accountName`) |
| 500 on save: `Promise.withResolvers is not a function` | `tedious` 20 needs Node 22; the app ran Node 20 | Runtime, `engines` and CI all on Node 22 |
| Sign-in tokens stopped being issued | `azuread_application` removed the `api://` URI owned by `azuread_application_identifier_uri` | `lifecycle { ignore_changes = [identifier_uris] }` |

Also: an Azure-added `hidden-link` tag on the Function App is now ignored, so `terraform plan` ends with "No changes."

## Lessons

- Check plan limits before designing around a feature: "Static Web Apps has built-in auth and APIs" is true, but the useful parts (linked backends, custom auth) are Standard-only.
- Money in integer paise from day one. Floats are fine until the first invoice that's off by ₹0.01.
- Keep CI, local and production on the same runtime version. A security upgrade raised the minimum Node version, and only the deployed app noticed.
- After every apply, `terraform plan` should say "No changes". Any permanent diff is a bug waiting to bite.

## Next (Day 3)

Excel generation from the invoice template with ExcelJS (A4, fit to one page, fixed print area), stored in Blob Storage.
