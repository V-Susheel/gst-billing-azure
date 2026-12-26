# Day 8: Party picker, test environment and deployment pipeline

**Date:** 2026-12-19 to 25

## Part 1: a party picker that works the same everywhere

The *Received from*, *Paid to*, *Supplier* and invoice *Customer* boxes used the browser's built-in suggestion list (`datalist`). In testing it misbehaved: once text was typed it showed only exact-prefix matches, it couldn't say who is a customer and who a supplier, it looked different in each browser, and it offered no way to add someone missing.

![Party picker (fictional data)](../images/web-party-picker.png)

- **`PartyPicker`** replaces it in all four places:
  - click (or the ▾) shows everyone; typing filters by any part of the name or the GSTIN;
  - **customers first** for invoices and payments received, **suppliers first** for purchase bills and payments made, each labelled *Customer*, *Supplier* or *Customer & supplier*, with the GSTIN;
  - arrow keys and Enter, or the mouse;
  - when the typed name isn't in the list, the last line offers **+ Add "…" as a new customer/supplier**, opening the form with the name filled in.
- A typed name still counts as chosen when it matches a saved one ignoring case, extra spaces and a final full stop; extra words (e.g. "LTD") don't match, so picking from the list is the safe way.
- Tests: web 24 (new: customer-first and supplier-first order, search by part of a name or GSTIN, name matching rules). Checked in the browser: keyboard pick on the invoice, supplier-first list in *Payment made* loading that supplier's unpaid bills, and *+ Add* from the purchase bill.

## Part 2: test environment and pipeline

See [docs/environments.md](../environments.md) for the setup steps.

- **Test environment** (`environment = "dev"`): a complete second copy with its own free database (sample data only), API, site, sign-in apps and budget. Only the maintainer is on its allow-list, and its API also accepts the page running on `localhost`. The SQL free offer allows 10 databases per subscription, all in one region, so test uses the production region.
- **`scripts/tf.ps1`** keeps each environment's settings and state apart (`terraform.tfvars` + `backend.hcl` for prod, `dev.tfvars` + `backend-dev.hcl` for test, separate `.terraform` folders).
- **Deploy identities without secrets** (`infra/terraform/deploy.tf`): one per environment, trusted by Entra ID only for GitHub Actions jobs in the matching GitHub environment (`repo:…:environment:test` / `production`). Each can publish to its own Function App (*Website Contributor*) and read its own Static Web Apps' deployment token (*Contributor* on those sites only). It can't touch the database, the stored invoices or any infrastructure.
- **`deploy` workflow**: on merge to `main`, one job tests and builds everything once (API package with production dependencies only, the web page, the demo), then the same artifact goes to **test** automatically and to **production** only after approval in the GitHub `production` environment, with the public demo. One deployment at a time.
  - Deploys with `az functionapp deploy`, the CLI path for Flex Consumption, rather than `Azure/functions-action`, whose repository was disabled for a while this year.
  - The Static Web Apps deployment token is read at deploy time and masked; nothing is stored in GitHub.
  - **New database migrations** are listed in the run summary and as warnings, so they're run on test, then on production before approving.
- **Build once**: the web page now reads its sign-in IDs and API address from `/config.json`, written per environment at deploy time by `app/scripts/write-site-config.mjs` (which also writes the security headers). A local build still works with `app/.env.production.local`.
- **Smoke test** after each deployment (`scripts/smoke-test.sh`): API health, 401 without sign-in on `/me` and `/documents`, the page loads, `config.json` points at this environment's API, the CSP header is present. A failure stops the run before production.
- Checked here: `actionlint` passes on all workflows; the smoke test passes against a stand-in server; the page signs in with `config.json` and says exactly what's missing without it; web tests 24, API tests 87.

## Decisions

- **Environment-scoped OIDC subjects** rather than branch subjects: a job only gets Azure access after GitHub's environment rules have passed (branch `main`, and approval for production).
- **Migrations by hand, for now**: automating them needs the deploy identity to be a database owner and runner IPs allowed through the SQL firewall. With one migration every few days, a reminder in the pipeline is safer than widening that access.

## Next (Day 9)

The yearly archive to Google Cloud Storage (ADR 0003), with Workload Identity Federation from the Function App: again no stored keys.
