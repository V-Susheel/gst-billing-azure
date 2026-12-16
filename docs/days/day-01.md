# Day 1: Foundation

**Date:** 2026-12-15

## Problem

My father runs three small GST-registered firms. Billing lived in nine macro-enabled Excel workbooks (quotation, proforma and tax invoice for each firm) plus a separate ledger workbook. They only worked on one Windows PC:

- invoices were saved to a hard-coded `E:\` folder
- the ledger used ADODB and ActiveX controls (Windows desktop Excel only)
- VBA does not run in Excel on the web or on phones

Goal: let him bill and track payments from any device, keep records off a single hard drive, and do it for ₹0 a month.

## Done today

- Architecture and three ADRs: serverless on Azure free tiers, store Excel / generate PDF, archive old years to GCS
- Azure SQL schema (`db/migrations/V001__initial_schema.sql`)
  - firms, parties (customers + suppliers), items with HSN/SAC and GST rate
  - quotation / proforma / tax invoice in one `documents` table with a quotation → invoice link
  - per-firm, per-type, per-financial-year numbering with a lock-safe stored procedure
  - CHECK constraint: CGST+SGST or IGST, never both
  - payments received / paid, purchase bills, opening balances, archive manifest
  - views that replace the old Excel Sales, Purchase and View sheets
- Terraform foundation: resource group, Entra-only SQL server, **SQL free offer via `azapi`** with auto-pause on limit, storage with versioning and no shared keys, Static Web App (Free), budget alert
- CI: `terraform fmt` + `validate`, Checkov scan, Gitleaks secret scan (public repo)

## Decisions and lessons

- `azurerm_mssql_database` doesn't expose the free-offer flags, so the database is an `azapi_resource` calling the ARM API directly. Good example of mixing providers when one lags behind the API.
- Free-offer database set to **AutoPause** on limit exhaustion: worst case it pauses until next month, it never bills.
- Invoice totals are stored, not only computed, so an issued invoice can't silently change if a GST rate is edited later.
- Numbering can be seeded (`doc_sequences.next_number`) to continue from the last Excel invoice number mid-year.

## Next (Day 2)

Azure Functions API in TypeScript: save invoice, allocate number, GST split by place of supply, amount in words (lakh / crore), unit tests.
