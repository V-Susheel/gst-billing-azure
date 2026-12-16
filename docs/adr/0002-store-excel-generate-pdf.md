# ADR 0002: Store Excel, generate PDF on demand

- Status: Accepted
- Date: 2026-12-15

## Context

Each issued invoice needs a durable file copy, and customers usually want a PDF (often over WhatsApp). Storing both doubles storage and keeps two copies to manage.

## Decision

- The **invoice data in SQL is the source of truth.**
- On issue, an **Excel (.xlsx) copy** is produced by filling the business's existing invoice template with ExcelJS and stored in Blob Storage at `{firm}/{fiscal-year}/{doc-no}.xlsx`.
- **PDF is never stored.** It is rendered from the SQL data with pdfmake each time it is downloaded.
- Headless Chromium (Puppeteer/Playwright) and Excel→PDF conversion (LibreOffice) are rejected: too heavy for Flex Consumption and would eat the free grant.

## Consequences

- Only one file per invoice to store, back up and archive.
- Excel files are editable, so the API has read-only access to issued files and Blob versioning + soft delete record any change.
- The archive (ADR 0003) must include the invoice **data** (JSON), not just the Excel files, so PDFs can still be regenerated after cleanup.
