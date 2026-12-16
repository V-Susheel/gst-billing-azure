# ADR 0001: Serverless on Azure free tiers

- Status: Accepted
- Date: 2026-12-15

## Context

The business used macro-enabled Excel workbooks (VBA) on a single Windows PC. Invoices were saved to a fixed `E:\` path and the ledger relied on ADODB and ActiveX controls. None of this runs in a browser, on a phone, or on another machine.

Options considered:

1. Keep Excel and sync through OneDrive (still needs desktop Excel on Windows)
2. Off-the-shelf GST billing app (Vyapar, Zoho Invoice, myBillBook)
3. Google Sheets + Apps Script
4. Custom PWA on Firebase / Supabase
5. Custom PWA on Azure

## Decision

Option 5: React PWA on Azure Static Web Apps, Azure Functions (Flex Consumption), Azure SQL Database free offer, Blob Storage. Infrastructure in Terraform, CI/CD in GitHub Actions.

## Consequences

- Works on any device with a browser; installable on Android/iOS home screen.
- Monthly cost stays at ≈ ₹0 within free allowances; guarded by SQL auto-pause on free-limit exhaustion and a budget alert.
- Free tiers carry no SLA. Acceptable for a small business; Standard tiers are a config change if needed.
- The SQL database pauses after idle time, so the first request after a pause is slow (cold start). The UI shows a "waking up" state.
- More to build and maintain than an off-the-shelf app, in exchange for full control of layout and data.
