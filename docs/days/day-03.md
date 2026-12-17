# Day 3: The Excel invoice

**Date:** 2026-12-17

![Sample invoice (fictional data)](../images/sample-invoice.png)

## Goal

Every saved invoice gets an Excel copy that looks exactly like the owner's original template, prints on one A4 page, and is stored in Azure Storage, not on one PC.

## Done today

- **`excel.ts`** draws the original layout in code with ExcelJS: same columns (S.No … Total Amount), column widths, merged cells, fonts, borders and number formats. No copy of the real workbook is in the repo, so there's no business data to leak.
  - **Live formulas** with cached results (`ROUND(E18*F18,2)`, `SUM(...)`, CGST/SGST/IGST driven by `J17`), so editing a quantity in Excel recalculates, just like the old sheet. `fullCalcOnLoad` makes Excel recalculate on open.
  - **GST / IGST** switches the table header and the summary lines.
  - **Disc%** (column H) hidden when discounts are off, as the original does.
  - **Long descriptions** wrap; row heights are estimated so the text isn't cut off.
  - **Quotation / Proforma** titles and labels.
  - **Printing**: A4 portrait, fit to 1 page, fixed print area. If one page would shrink the text below 60% (e.g. 45 long lines), it flows onto extra pages at full width with the headings repeated, and the API reports `onePage: false` so the web page can warn first.
  - Browser-safe, so the public demo (ADR 0005) can generate the same file without a server.
- **Storage**: `blob.ts` uploads to `invoices/{firm}/{fiscal-year}/INV-0101.xlsx` with the Function App's managed identity. Paths are validated (no `../`).
- **Saving**: after the invoice commits, the Excel copy is built **from what was stored in SQL**, its total is checked against the saved grand total, then uploaded. If storage hiccups, the invoice is still saved and the file is rebuilt on first download.
- **Download**: `GET /api/documents/{id}/file?format=xlsx`.
- **15 new tests** (61 total): layout cells, formulas and cached results, totals vs the saved invoice, IGST + hidden Disc%, quotation labels, row growth, one-page print settings, overflow to more pages, table extension past 39 lines, safe blob paths.
- **Visual check**: sample invoices converted to PDF with LibreOffice in CI-like conditions; normal invoice = 1 page at ~78% scale.
- **ADR 0005**: demo / test / production environments and the promotion flow.
- CI now runs every check on every pull request, so they can be required by the `main` ruleset.

## Found in review (Excel print preview)

- **Missing lines in Excel only.** The outer left/right edges and the Amount | Disc% line showed in LibreOffice but not in Excel's print preview. The borders were stored on one side of each shared edge; Excel can drop such a line at some print scales. Fix: every line is now written on **both** neighbouring cells (what Excel does when you draw borders by hand), and the outer frame is `medium`. Tests check both sides.
- **HSN column too narrow.** ExcelJS silently omits a column width equal to its default (9), so Excel used 8.43. Width is now 9.14, with a test.

Lesson: check output in the app the user actually uses, not only in a converter.

## Supply-chain decision

ExcelJS 4.4.0 (latest, Dec 2024) depends on old versions of `unzipper`, `archiver`, `uuid` and `minimatch` with published advisories. `npm audit`'s suggested fix was downgrading ExcelJS to 1.7.0 (2019). Instead:

- ExcelJS reads and writes in memory through JSZip (no advisory). The flagged packages are only used by its **streaming** reader/writer, which this project never calls.
- `package.json` `overrides` pin those packages to patched releases. Tests prove a full write → read round trip still works.
- Result: `npm audit --omit=dev` reports 0 vulnerabilities, and CI keeps enforcing it.

## Next (Day 4)

PDF download from the same data with pdfmake, also browser-safe.
