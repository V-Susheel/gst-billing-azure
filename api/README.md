# api

Azure Functions (Flex Consumption, Node 20, TypeScript). Built from Day 2.

Planned endpoints:

| Method | Route | Purpose |
|---|---|---|
| POST | `/api/documents` | Create draft quotation / proforma / invoice |
| POST | `/api/documents/{id}/issue` | Allocate number, freeze totals, store Excel copy |
| POST | `/api/documents/{id}/convert` | Quotation → proforma → invoice |
| GET | `/api/documents/{id}/file?format=xlsx\|pdf` | Download Excel (stored) or PDF (rendered) |
| POST | `/api/payments` | Record payment received / paid |
| GET | `/api/ledger/{partyId}` | Party balance and history |
| timer | monthly | Archive old financial years to GCS (ADR 0003) |

`templates/` will hold the invoice layout as a macro-free `.xlsx` with placeholder data only.
