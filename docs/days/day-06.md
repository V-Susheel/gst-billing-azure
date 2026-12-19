# Day 6: Real firms, bank accounts, editing, cancelling, converting

**Date:** 2026-12-18 to 19

## Part 1: firms, bank accounts, state picker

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

## Part 2: changing saved documents

- **Edit** a saved invoice, quotation or proforma: **Edit** unlocks the sheet; **Save changes** keeps the same number, recalculates everything on the server and rebuilds the stored Excel copy (Blob versioning keeps the previous file too). An optional reason can be given.
  - **History**: before every change, the whole document (header and lines) is stored as JSON in `document_revisions` with who, when and why. The page shows "Changed 2 times — last on … by …" and a list of earlier versions with their totals. The Function App can't delete history (`DENY DELETE`, Day 1).
  - **No lost updates**: every change sends the version it was based on. If the document changed in the meantime (another tab, another device), the API refuses with a clear message instead of overwriting (optimistic concurrency, checked under an update lock).
  - The **date stays in the same financial year**, because the number belongs to that year's series. The firm and document type can't change.
- **Cancel** with a reason: the number stays used (no gaps in GST numbering), the document stays in the list struck through, the page shows who cancelled it, when and why, and the PDF and Excel titles read **GST INVOICE (CANCELLED)**. A cancelled document can't be edited or converted.
- **Convert**: a saved quotation shows **Make proforma** and **Make invoice**; a proforma shows **Make invoice**. The new document opens with the same customer, items and bank, today's date, gets its own number and stays linked: "Made from QUO/2026-27/0007" on the invoice and "Converted to INV/2026-27/0245" on the quotation. The API enforces the direction (never invoice → quotation) and refuses cancelled sources.
- **Letterhead kept with each document** (migration `V005`): name, address, mobile and GSTIN are copied when a document is issued, like the bank account, so a later name or GSTIN change never alters invoices already issued. Existing documents were given their firm's current details.
- **Firm script messages name the row**, e.g. `state_code must equal the first two digits of the GSTIN: harshita (GSTIN starts 37, state_code 36)`.
- Tests: API 79, web 16 (new: edits keep the number and history, stale version refused, date kept in the financial year, cancel blocks changes and conversion, conversion directions, CANCELLED in Excel and PDF titles). Checked in the browser: edit → history, cancel → CANCELLED PDF, quotation → invoice with the link shown.

## Decisions

- **Edit in place, keep the past.** Indian GST practice allows correcting an invoice before the return is filed. Keeping every earlier version (instead of issuing a new number) matches how the owner worked in Excel, without losing the audit trail. After returns are filed, corrections should be credit/debit notes; that's a later feature.
- **Optimistic concurrency** rather than locking documents while someone is editing: it's one user most of the time, and a clear "changed since you opened it" is enough.

## Next (Day 7)

The ledger: payments received against invoices, Pending/Paid worked out from them, and party balances.
