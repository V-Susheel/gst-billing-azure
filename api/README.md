# api

Azure Functions (Flex Consumption, Node 22, TypeScript, v4 programming model).

Every endpoint except `/api/health` requires a valid Entra ID token for an allowed user (ADR 0004).

| Method | Route | Purpose | Status |
|---|---|---|---|
| GET | `/api/health` | Liveness, no data | Day 2 |
| GET | `/api/me` | Who is signed in | Day 2 |
| POST | `/api/documents` | Save and number a quotation / proforma / tax invoice | Day 2 |
| GET | `/api/documents?firmId=&fiscalYear=&q=&docType=&from=&to=` | Invoices page search | Day 2 |
| GET | `/api/documents/{id}` | Open an old invoice | Day 2 |
| GET | `/api/documents/{id}/file?format=xlsx` | Download the stored Excel copy (rebuilt if missing) | Day 3 |
| GET | `/api/documents/{id}/file?format=pdf` | PDF drawn on demand from SQL, one A4 page, never stored | Day 4 |
| POST | `/api/payments` | Record payment received / paid | Day 7 |
| timer | yearly, 25 Feb | Archive the previous Feb–Jan year to GCS | Day 9 |

```bash
npm ci
npm test          # 59 unit tests: GST maths, words, auth, validation, Excel layout
npx tsx scripts/sample-invoice.ts   # writes sample invoices (fictional) to test-output/
npm run build
cp local.settings.example.json local.settings.json   # git-ignored; fill in
func start
```

Key modules:

- `src/lib/money.ts` – invoice arithmetic in integer paise (same formulas as the Excel template)
- `src/lib/words.ts` – amount in words, Indian numbering
- `src/lib/auth.ts` – token validation: signature, tenant, audience, expiry, role, allow-list
- `src/lib/documents.ts` – transactional save with server-side totals; Excel copy built from stored data
- `src/lib/excel.ts` – invoice workbook in the original layout (browser-safe)
- `src/lib/blob.ts` – Blob Storage with managed identity
