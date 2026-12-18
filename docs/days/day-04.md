# Day 4: The PDF invoice

**Date:** 2026-12-18

![Sample PDF invoice (fictional data)](../images/sample-invoice-pdf.png)

## Goal

A **Download PDF** button that gives a one-page A4 invoice in the same layout as the Excel copy, ready to send on WhatsApp or email. The PDF is made fresh each time from the saved invoice and is never stored (ADR 0002).

## Done today

- **`invoice.ts`**: the invoice data both files are drawn from (firm, parties, lines, GST/IGST, Disc% on/off), plus shared helpers (titles, dates, file names). The Excel and PDF builders take exactly the same input, so they can't show different data.
- **`pdf-layout.ts`** draws the Excel layout with pdfmake: same columns and proportions, header, Billed to / Shipped to, item table, totals row, amount in words, bank details, signature and the tax summary (Total before tax, IGST, CGST, SGST, Grand Total, Round-Off). The outer frame is thicker, as in the Excel copy.
  - **One page, filled like the sheet.** The invoice is laid out once to measure where it ends, then the free space under the items is filled so the footer sits at the bottom of the page, like the Excel template's blank rows. Two renders, about 40–90 ms.
  - **Long invoices** shrink step by step (100% down to 60%) to stay on one page. Past that, the PDF uses more pages with the column headings repeated, and the footer is never split. It's the same rule as the Excel print.
  - **GST / IGST** headings and summary, **Disc%** column dropped when discounts are off, **Quotation / Proforma** titles.
  - **Fonts**: only the 14 standard PDF fonts (Helvetica, Times), so nothing has to be shipped or embedded and every PDF reader shows them. They can't print ₹, so amounts show `Rs.`, and characters outside Windows-1252 print as `?` instead of breaking the file.
  - **Browser-safe**: the layout imports no Node APIs and no pdfmake. The caller passes pdfmake in, so the Day 5 demo page can build the same PDF in the browser with nothing saved. A test enforces this.
- **`pdf.ts`**: pdfmake for the server, with URL access blocked and local-file access limited to the standard font names, so nothing in an invoice's text can make the API fetch or read anything.
- **Download**: `GET /api/documents/{id}/file?format=pdf` (Excel is still the default). It reads the invoice from SQL, draws the PDF, checks its total against the saved grand total (same guard as Excel), and returns it. **Blob Storage isn't touched.** `format` is validated: anything other than `xlsx` or `pdf` gets a 400.
- **9 new tests** (70 total): one page at full size, totals/words/CGST/SGST/IGST text, IGST headings and hidden Disc%, quotation/proforma labels, shrink to fit, multi-page for 60 lines (the API maximum) with the real page count checked in the file, safe text, browser-safety of the layout, and `format` validation.
- **Design change: yearly archive.** The archive now runs once a year on 25 February and moves the previous February–January year to Google Cloud. Unpaid invoices stay in Azure until they're settled. ADR 0003 is amended, and the `V003` migration reshapes the two (still empty) archive tables.

## Decisions

- **Draw, don't convert.** Converting the Excel file to PDF would need LibreOffice or a paid service on the server. Drawing the PDF from the same data takes 50 ms, costs nothing, and also works in a browser.
- **Measure, don't guess.** Row heights depend on how text wraps. Instead of estimating them, the first render finds where the content ends, and the second uses that.
- **Standard fonts over an embedded font.** Embedding a Unicode font would print ₹ but adds about 300 KB to every PDF and to the demo page. `Rs.` is common on Indian invoices.

## Next (Day 5)

The web page: an invoice editor laid out like the Excel sheet, the invoices list with Excel/PDF download, and the public demo mode.
