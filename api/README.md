# api

Azure Functions (Flex Consumption, Node 20, TypeScript, v4 programming model).

Every endpoint except `/api/health` requires a valid Entra ID token for an allowed user (ADR 0004).

| Method | Route | Purpose | Status |
|---|---|---|---|
| GET | `/api/health` | Liveness, no data | Day 2 |
| GET | `/api/me` | Who is signed in | Day 2 |
| POST | `/api/documents` | Save and number a quotation / proforma / tax invoice | Day 2 |
| GET | `/api/documents?firmId=&fiscalYear=&q=&docType=&from=&to=` | Invoices page search | Day 2 |
| GET | `/api/documents/{id}` | Open an old invoice | Day 2 |
| GET | `/api/documents/{id}/file?format=xlsx\|pdf` | Excel (stored) / PDF (rendered) | Day 3–4 |
| POST | `/api/payments` | Record payment received / paid | Day 7 |
| timer | monthly | Archive old financial years to GCS | Day 9 |

```bash
npm ci
npm test          # 46 unit tests: GST maths, amount in words, auth, validation
npm run build
cp local.settings.example.json local.settings.json   # git-ignored; fill in
func start
```

Key modules:

- `src/lib/money.ts` – invoice arithmetic in integer paise (same formulas as the Excel template)
- `src/lib/words.ts` – amount in words, Indian numbering
- `src/lib/auth.ts` – token validation: signature, tenant, audience, expiry, role, allow-list
- `src/lib/documents.ts` – transactional save with server-side totals
