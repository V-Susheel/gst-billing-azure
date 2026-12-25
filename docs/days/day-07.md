# Day 7: The ledger

**Date:** 2026-12-19

![Ledger: outstanding balances (fictional data)](../images/web-ledger.png)

## Goal

Replace the Excel Ledger (Sales, Purchase and View sheets): record what customers pay and what is paid to suppliers, and always know who owes what. **Paid / Partly paid / Pending is never typed: it is worked out from the payments.**

## Done today

### Database (`V006`)
- **`payment_allocations`**: one payment can settle **several invoices** (or purchase bills), and part of one. What isn't allocated is an **advance** and can be used later, when the next invoice is issued.
- **TDS** on payments received: the customer deducts it and pays the rest; payment + TDS together settle the invoice (₹1,18,000 invoice = ₹1,15,640 received + ₹2,360 TDS → Paid).
- **Void, never delete**: a wrong payment or purchase bill is voided with a reason and stays on record. A bill with payments can't be voided until those payments are.
- Views recalculated from allocations: `v_sales_register` (received, due, status), `v_purchase_register`, and `v_party_balance` (opening + invoiced − received − TDS − purchased + paid; positive = the party owes the firm). Payments recorded the old way (one invoice) were moved into allocations.

### API
- `POST /api/payments` (received or made, with TDS and allocations), `GET /api/payments`, `POST /api/payments/{id}/allocate` (use an advance), `POST /api/payments/{id}/void`.
- `POST|GET /api/purchase-bills`, `POST /api/purchase-bills/{id}/void`.
- `GET /api/ledger/outstanding`, `GET /api/ledger/statement`, `GET /api/ledger/open-items`.
- **No over-settling, even with two devices at once**: the invoices being settled are locked while the payment is checked and saved, and a payment can never settle more than is due on an invoice, or more than was paid.
- Invoices stay consistent with their payments: an invoice with payments can't be cancelled, can't change customer, and can't be edited below what's already been received, until those payments are voided.
- The invoice search shows each invoice's payment status and due amount, and can list only unpaid ones.
- Parties can now be **suppliers** too (a purchase bill marks them as one).

### Web page
- **Invoices** list: a Paid / Partly paid / Pending badge with the amount due, and a *Payment: Not fully paid* filter.
- **An opened invoice** shows its status ("₹15,000 of ₹26,078 received — ₹11,078 due") and a **Record payment** button.
- **Payment dialog**: party, date, amount, TDS, mode (NEFT, UPI, cheque, …) and UTR/cheque no. It lists the party's unpaid invoices and **settles the oldest first** as the amount is typed; amounts can be changed by hand. Anything left over is kept as an advance, and it says so before saving. Save waits until the unpaid list has loaded, so a quick click can't turn a payment into an advance.
- **Ledger** tab:
  - **Outstanding**: every party's opening, invoiced, received + TDS, purchased, paid and balance (Dr = they owe, Cr = the firm owes), with totals "To receive" and "To pay".
  - **Party statement**: date-wise with Debit, Credit and running balance, like a Tally ledger, and **Print**.
  - **Payments**: all receipts and payments with what each settled; **Use advance** and **Void**.
  - **Purchases**: supplier bills with status and due, **Void**; the bill dialog works out GST from a rate (0–40%).
- The demo does all of this in the browser with the same rules (`api/src/lib/ledger-rules.ts`, shared).

### Fixes after first use
- `V006` first failed because V001 already has an index called `ix_payments_party`; the new one is `ix_payments_party_date`. The migration's transaction rolled everything back, so it was simply run again.
- **A payment to someone not in the list** ("Hacop Pumps LTD") only said "Choose the supplier you paid". The dialog now says the name isn't in the list yet and offers **add it as a new supplier/customer** right there, with the typed name filled in. Names now match ignoring case, extra spaces and a trailing full stop, in the payment, purchase-bill and invoice pickers.

### Tests
- API 87 (new: oldest-first allocation and advance, over-settling refused, TDS counted as settled, running balance with same-day ordering, amount parsing, payment and purchase-bill validation).
- Web 20 (new: payment + TDS marks Paid, advance used later and voided back to Pending, over-settling and cancelling-with-payments refused, supplier balance shown as Cr, statement closing = last running balance).
- Checked in the browser: record a payment with TDS from an invoice → Paid; Outstanding; party statement; a purchase bill with GST from the 18% button.

## Decisions

- **Allocations, not a status column.** Status is a fact derived from money, so it can't drift from the payments. Partial payments, one payment for many invoices, and advances all fall out of the same table.
- **TDS counts as received.** The customer pays it to the government on the firm's behalf, and it appears in the firm's Form 26AS, so the invoice is settled.
- **Opening balances** from the Excel ledger are loaded at go-live (Day 10) per party, into `opening_balances` (source `MIGRATION`).

## Next (Day 8)

A test environment and a deployment pipeline: GitHub Actions with OIDC (no secrets), build once, deploy to test automatically and to production only after approval.
