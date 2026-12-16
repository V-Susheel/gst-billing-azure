# ADR 0003: Archive old financial years to Google Cloud Storage

- Status: Accepted (implementation planned for Day 9)
- Date: 2026-12-15

## Context

Azure resources should stay inside free allowances and be reusable. GST law (CGST Act, section 36) requires books and invoices to be kept until 72 months after the due date of the annual return for that year, so archived data must not be deletable during that period.

## Decision

- A monthly timer Function archives every financial year **older than the previous one** (time-based), with size thresholds as a safety net (SQL > 80% of 32 GB, Blob > 4 GB).
- One object per firm per financial year: a zip of all Excel files plus `data.json` (full invoice/ledger rows) and `manifest.csv`. This keeps Class A operations far below the free 5,000 / month.
- Target: a GCS **Standard** bucket in a free-tier US region with an **8-year retention policy** (bucket lock), so objects cannot be deleted early.
- Authentication: **Workload Identity Federation** from the Function's Azure managed identity. No GCP service account keys.
- Azure rows and blobs are deleted **only after** the uploaded object is read back and its CRC32C matches, and an `archive_manifest` row is written.
- Before deletion, each party's closing balance is written as the next year's opening balance so ledgers stay correct.
- A monthly restore drill opens one random archived invoice and rebuilds its PDF.

## Consequences

- Archive data sits in a US region. It must remain retrievable on demand for GST purposes; the app can fetch and render archived invoices.
- Old years are read-only and slower to open.
