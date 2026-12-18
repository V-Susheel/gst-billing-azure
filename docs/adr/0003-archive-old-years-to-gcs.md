# ADR 0003: Archive each February-to-January year to Google Cloud Storage

- Status: Accepted (implementation planned for Day 9)
- Date: 2026-12-15
- Amended: 2026-12-18. The archive now runs once a year in February and covers 1 February to 31 January, instead of running monthly and covering whole financial years.

## Context

Azure resources should stay inside free allowances and be reusable. GST law (CGST Act, section 36) requires books and invoices to be kept until 72 months after the due date of the annual return (GSTR-9) for that year, so archived data must not be deletable during that period.

The owner wants one archive per year, cut from February to February, for example February 2027 to February 2028. GST years run April to March, so each archive holds the last two months of one financial year and the first ten months of the next.

## Decision

### When and what

- A **yearly** timer Function runs on **25 February** at 09:00 IST (`0 30 3 25 2 *`, UTC). By then the January monthly returns (GSTR-1 on the 11th, GSTR-3B on the 20th) are due, so January's invoices have already been reported.
- Each run archives the window **1 February of last year to 31 January of this year**:

  | Run | Window archived |
  |---|---|
  | 25 Feb 2028 | 1 Feb 2027 to 31 Jan 2028 |
  | 25 Feb 2029 | 1 Feb 2028 to 31 Jan 2029 |

- The **first run (February 2028)** also takes everything dated before its window, such as invoices from go-live in January 2027 and any history imported from the Excel files. No run happens in February 2027.
- Documents are placed in a window by `doc_date`, payments by `payment_date` and purchase bills by `bill_date`.
- The job can also be started by hand from the portal if storage fills up early. Size alerts (SQL > 80% of 32 GB, Blob > 4 GB) are emailed by Azure Monitor (Day 10) rather than checked by a monthly job.

### What goes to Google Cloud

- One object per firm per window, named like `firm/2027-02_2028-01.zip`. It holds all Excel files, `data.json` (every invoice, line, payment and purchase-bill row) and `manifest.csv`. This keeps Class A operations far below the free 5,000 a month.
- Target: a GCS **Standard** bucket in a free-tier US region with an **8-year retention policy** (bucket lock), so objects cannot be deleted early.
- Retention needed: 72 months after the GSTR-9 due date of the **later** financial year in the window. For February 2027 to January 2028 that is FY 2027-28, with GSTR-9 due 31 December 2028, so the data must be kept until 31 December 2034. Eight years from the February 2028 upload (February 2036) covers this. `archive_manifest.retain_until` records the date.
- Authentication: **Workload Identity Federation** from the Function's Azure managed identity. No GCP service account keys.

### What is removed from Azure

- Azure rows and blobs are deleted **only after** the uploaded object is read back, its CRC32C matches, and an `archive_manifest` row is written.
- **Unpaid invoices stay in Azure.** An invoice with a balance still due is copied into the archive but kept in Azure, with its payments, so the ledger can still show it as Pending and new payments can be linked to it. A later run removes it once it is fully paid.
- Ledgers stay correct: for each party and financial year, the net amount of the rows removed is written to `opening_balances` with `source = 'ARCHIVED'` and the window's end date. The ledger view adds it to the remaining rows, so closing balances do not change.
- After each run, a restore check opens one random archived invoice and rebuilds its PDF.

## Consequences

- At most about 13 months of invoices are in Azure at once, which keeps SQL and Blob well inside the free tiers.
- Right after a run, January's invoices are already archived. Opening one, or any older invoice, is read-only and slower because it is fetched from Google Cloud.
- One financial year is split across two archive files (February–March in one, April–January in the next). Searching a full financial year after archiving reads both.
- Archive data sits in a US region. It must remain retrievable on demand for GST purposes; the app can fetch and render archived invoices.
