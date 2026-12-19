# Day 6: Real firms, state picker, loading message

**Date:** 2026-12-18 (part 1)

## Done so far

- **The owner's firms** go into the database with `db/firm-details.example.sql`, copied to the git-ignored `db/local/` and filled in there, so real GSTINs and bank accounts never reach this public repo. The script:
  - adds or updates each firm's name, address, mobile and GSTIN (exactly what the Firm dropdown and the letterhead print) and its bank accounts;
  - checks GSTIN, IFSC and state code formats first and changes nothing if a row is wrong;
  - hides the demo firms from the dropdown (their test invoices are removed at go-live);
  - sets where numbering continues from the old Excel files. Numbers only move forward, so running it again can never reuse one;
  - can be re-run whenever a detail changes. New invoices and every PDF downloaded afterwards use the new letterhead; each invoice keeps its own bank account. Excel copies already saved keep everything as saved.
- **Several bank accounts per firm** (one firm uses 3–4). Migration `V004` adds `firm_bank_accounts` (one default per firm, enforced by a filtered unique index) and moves each firm's existing account into it. The invoice page shows a **Bank account** dropdown under the amount in words, starting on the firm's default. The chosen account is **copied onto the invoice when it's issued** (`documents.bank_*`), so an invoice always prints the account it was issued with, even if that account is later changed or closed. Older invoices were given their firm's default account. The firm setup script lists each firm's accounts and checks that each firm has exactly one default. An account dropped from the list is hidden, never deleted.
- **State dropdown** for customers without a GSTIN: state names with their GST code (Telangana (36), Andhra Pradesh (37), …), the firm's own state first and preselected. With a GSTIN, the state is shown as read from its first two digits. The API now accepts only real state codes (`api/src/lib/states.ts`, shared with the page).
- Tests: API 76, web 13 (new: default and chosen bank account, a firm can't use another firm's account, the account is kept on the invoice). Checked in the browser: picking the second account in the demo prints it on the PDF.
- **Loading message** (fix after Day 5): the page now says "Loading firms and customers…", and after 4 seconds explains that the database is waking up, instead of showing a blank screen while the API waits for the paused database. It also says so if no firms are set up.

## Next (part 2)

Quotation → Proforma → Invoice conversion, and editing or cancelling a saved invoice with its history (`document_revisions`).
