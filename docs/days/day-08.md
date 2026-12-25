# Day 8: Party picker, then test environment and pipeline

**Date:** 2026-12-19 (part 1)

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

## Next (part 2)

A test environment and a deployment pipeline: GitHub Actions with OIDC (no stored secrets), build once, deploy to test automatically and to production only after approval.
