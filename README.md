# GST Billing on Azure

A serverless GST invoicing and ledger app for a small Indian family business, built on Azure free tiers so it runs for **≈ ₹0 / month**.

It replaces a set of macro-enabled Excel workbooks (one per firm × quotation / proforma / tax invoice, plus a separate ledger) that only worked on one Windows PC. The goal: create invoices and track payments **from any phone or laptop**, with records stored safely in the cloud instead of on one hard drive.

> Built in the open, day by day. See [`docs/days/`](docs/days) for the build log.

<p align="center"><img src="docs/images/web-editor.png" alt="Invoice editor, laid out like the Excel sheet (fictional data)" width="720"></p>

<p align="center"><img src="docs/images/sample-invoice.png" alt="Generated invoice, one A4 page (fictional data)" width="420"></p>

---

## What it does

| Area | Features |
|---|---|
| Documents | Quotation → Proforma → Tax Invoice (one-tap convert), per firm, per financial year numbering |
| GST | CGST + SGST for intra-state, IGST for inter-state, HSN/SAC, discounts, round-off, amount in words (Indian numbering: lakh / crore) |
| Files | **Excel** copy stored for every issued invoice (uses the original invoice template); **PDF** generated on demand for download/WhatsApp, never stored |
| Ledger | Sales and purchase ledgers, payments received / paid, pending dues per party, opening balances carried across financial years |
| Multi-firm | Several GST registrations under one login |
| Archive | Once a year (February), the previous February-to-January year is moved to Google Cloud Storage (locked for the GST retention period) and cleaned from Azure to stay inside free tiers; unpaid invoices stay until settled |

## Architecture

```mermaid
flowchart TB
    U["Owner's laptop / phone<br/>(browser)"] --> SWA["Azure Static Web Apps<br/>(Free plan, frontend only)"]
    U -- "Entra ID sign-in (MFA)<br/>bearer token" --> FN["Azure Functions<br/>(Flex Consumption, TypeScript)<br/>checks token, role, allow-list"]
    FN --> SQL[("Azure SQL<br/>serverless free offer")]
    FN --> BLOB[("Blob Storage<br/>Excel invoices, versioned")]
    FN -. "PDF on demand<br/>(pdfmake)" .-> U
    TMR["Yearly archive timer<br/>(25 Feb)"] --> GCS[("Google Cloud Storage<br/>retention-locked archive")]
    FN --- TMR
    GH["GitHub Actions<br/>+ Terraform"] -. deploys .-> SWA & FN & SQL & BLOB & GCS
```

```mermaid
flowchart LR
    A["Save invoice"] --> B["Assign number<br/>(locked sequence)"] --> C["Write rows to SQL"] --> D["Fill Excel template<br/>(ExcelJS)"] --> E["Store .xlsx in Blob"]
    F["Download PDF"] --> G["Read rows from SQL"] --> H["Render with pdfmake"] --> I["Stream to user"]
```

Design decisions are recorded as ADRs in [`docs/adr/`](docs/adr).

## Tech stack

| Layer | Choice | Why |
|---|---|---|
| Frontend | React + Vite web app on **Azure Static Web Apps (Free)** | Laptop-first page that looks like the Excel invoice; free hosting + SSL |
| API | **Azure Functions** (Flex Consumption, Node/TypeScript) | Scales to zero, monthly free grant |
| Database | **Azure SQL Database free offer** (serverless, auto-pause) | Relational data for invoices + ledger, 32 GB free for life |
| Files | **Azure Blob Storage** (LRS, versioning, soft delete) | Excel invoices, a few rupees per year |
| Archive | **Google Cloud Storage** (Always Free, retention policy) | Cross-cloud archive for 72-month GST record retention |
| IaC | **Terraform** (`azurerm` + `azapi`) | Reproducible infra; `azapi` for the SQL free-offer flags |
| CI/CD | **GitHub Actions** with OIDC | No stored cloud secrets |
| Security | Owner-only sign-in (Entra ID + MFA, app role, allow-list), Entra-only SQL, managed identities, no shared keys | Only the owner can open the data; no passwords in config (ADR 0004) |

## Cost (target: ₹0)

| Resource | Free allowance | Expected use |
|---|---|---|
| Static Web Apps (Free) | 100 GB bandwidth / month | < 1 GB |
| Functions (Flex Consumption) | 250k executions + 100k GB-s / month | a few thousand calls |
| Azure SQL free offer | 100k vCore-seconds + 32 GB / month | < 1 GB; auto-pauses when idle |
| Blob Storage | pay per GB (~₹2 / GB / month) | ~100 MB / year |
| Google Cloud Storage | 5 GB-months (US regions) | ~100 MB / year archived |

Guardrails: the SQL database is set to **auto-pause until next month** if the free allowance runs out (it never bills), and a resource-group **budget alert** emails at 50% and 100%.

## Roadmap

| Day | Scope | Status |
|---|---|---|
| 1 | Repo, architecture, ADRs, SQL schema, Terraform foundation, CI checks | ✅ |
| 2 | Functions API: save invoice, numbering, GST maths, amount in words; owner-only sign-in | ✅ |
| 3 | Excel copy in the original layout, one A4 page, stored in Blob Storage; download endpoint | ✅ |
| 4 | PDF download (pdfmake) in the same layout, one A4 page, never stored; browser-safe | ✅ |
| 5 | Web app: invoice editor laid out like the Excel sheet, invoices list, public demo mode | ✅ |
| 6 | Real firms and bank accounts, edit with history, cancel, quotation → proforma → invoice | ✅ |
| 7 | Ledger: payments against several invoices, TDS, advances, purchase bills, balances and party statements | ✅ |
| 8 | Party picker; test environment + deploy pipeline (OIDC, build once, approval before production, smoke tests) | ✅ |
| 9 | Yearly archive (Feb–Jan) to GCS with Workload Identity Federation | ⏳ |
| 10 | Monitoring, backups, restore drill, go-live | ⏳ |

## Repository layout

```
.
├── app/                  # PWA frontend (Day 5)
├── api/                  # Azure Functions (Day 2)
├── db/
│   ├── migrations/       # Versioned SQL schema
│   └── seed/             # Fictional sample data only
├── infra/terraform/      # All Azure (and later GCP) infrastructure
├── scripts/              # Bootstrap helpers
├── docs/
│   ├── adr/              # Architecture decision records
│   ├── days/             # Day-by-day build log
│   └── setup.md          # How to deploy your own copy
└── .github/workflows/    # CI: fmt, validate, security scan, secret scan
```

## Getting started

See [`docs/setup.md`](docs/setup.md).

## Data and privacy

This repository is public. It contains **no real business data**: every firm, GSTIN, customer and invoice in `db/seed/` is fictional. Real data lives only in the deployed Azure subscription. Never commit `terraform.tfvars`, `.env` files or exported invoices.

## License

[MIT](LICENSE) © 2026 Susheel Vemaraju
