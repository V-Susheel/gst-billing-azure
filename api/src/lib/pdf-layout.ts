import { calculateDocument, formatINR, parseFixed, type DocumentTotals } from './money';
import { amountInWords } from './words';
import { TITLES, ddmmyyyy, documentFileName, shipToOf, titleOf, type InvoiceSheetInput } from './invoice';

/**
 * Draws the invoice as a PDF in the same layout as the Excel copy (excel.ts):
 * same columns, header, Billed to / Shipped to, item table, totals and footer.
 * The PDF is made on demand and never stored (ADR 0002).
 *
 * One page: the invoice is laid out, measured, and the empty space under the items is
 * filled so the footer sits at the bottom of the A4 page, like the Excel print. If the
 * items don't fit, fonts shrink step by step down to 60%. Below that the invoice runs onto
 * more pages, with the column headings repeated, the same rule as the Excel copy.
 *
 * Browser-safe: no Node APIs and no pdfmake import. The caller passes in pdfmake
 * (server: pdf.ts; Day 5 demo page: pdfmake's browser build), and only the 14 standard
 * PDF fonts are used, so no font files have to be shipped.
 */

/** The part of pdfmake (0.3, server or browser build) this module needs. */
export interface PdfMaker {
  createPdf(docDefinition: Record<string, unknown>): { getBuffer(): Promise<Uint8Array> };
}

/** Standard PDF fonts: built into every PDF reader, nothing to download or embed. */
export const PDF_FONTS = {
  Helvetica: { normal: 'Helvetica', bold: 'Helvetica-Bold', italics: 'Helvetica-Oblique', bolditalics: 'Helvetica-BoldOblique' },
  Times: { normal: 'Times-Roman', bold: 'Times-Bold', italics: 'Times-Italic', bolditalics: 'Times-BoldItalic' },
};

export const PDF_MIME = 'application/pdf';

export interface InvoicePdf {
  data: Uint8Array;
  fileName: string; // e.g. INV-0101.pdf
  totals: DocumentTotals;
  pages: number;
  /** Font scale used (1 = full size). */
  scale: number;
}

export const MIN_PDF_SCALE = 0.6;
const SCALES = [1, 0.92, 0.85, 0.78, 0.71, 0.65, MIN_PDF_SCALE];

// A4 portrait in points, with the Excel copy's margins (0.3" sides, 0.4" top/bottom).
const PAGE = { width: 595.28, height: 841.89 };
const MARGIN = { side: 21.6, topBottom: 28.8 };
const CONTENT_WIDTH = PAGE.width - 2 * MARGIN.side;
const CONTENT_BOTTOM = PAGE.height - MARGIN.topBottom;

// Column widths from the Excel template (B..M); L and M are always merged, so they are one column here.
const COLUMN_UNITS: [string, number][] = [
  ['B', 5.71], ['C', 31.29], ['D', 9.14], ['E', 5.5], ['F', 9.29], ['G', 10.5],
  ['H', 6.43], ['I', 10.5], ['J', 6], ['K', 9.5], ['L', 15],
];

const BASE_FONT = 9; // pt at scale 1; the Excel copy prints Calibri 11 at about 87%
const END_MARKER = 'end-of-invoice';

// ---------------------------------------------------------------------------------------
// Text: the standard fonts only cover Windows-1252 characters.

const CP1252_EXTRAS = new Set([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x017d,
  0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x017e, 0x0178,
]);

/** Keeps text printable with the standard fonts: ₹ becomes "Rs.", anything else unsupported becomes "?". */
export function pdfSafeText(text: string): string {
  let out = '';
  for (const ch of text.replace(/\r\n?/g, '\n').replace(/\t/g, ' ')) {
    const code = ch.codePointAt(0)!;
    if (ch === '₹') out += 'Rs.';
    else if (ch === '\n' || (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) || CP1252_EXTRAS.has(code)) out += ch;
    else out += '?';
  }
  return out;
}

// ---------------------------------------------------------------------------------------
// A small grid helper, so the layout reads like the Excel builder (column letters, spans, lines).

type Cell = Record<string, unknown> & { border?: [boolean, boolean, boolean, boolean] };

class Grid {
  readonly body: Cell[][] = [];
  readonly heights: (number | 'auto')[] = [];
  private readonly owner: number[][] = []; // owner[r][k] = index of the cell covering column k

  constructor(readonly cols: string[]) {}

  private range(c1: string, c2: string): number[] {
    return this.cols.map((c, i) => (c >= c1 && c <= c2 ? i : -1)).filter((i) => i >= 0);
  }

  addRow(height: number | 'auto' = 'auto'): number {
    this.body.push(this.cols.map(() => ({ text: '' })));
    this.owner.push(this.cols.map((_, i) => i));
    this.heights.push(height);
    return this.body.length - 1;
  }

  /** Puts content across columns c1..c2 (hidden columns are skipped), optionally down rowSpan rows. */
  put(r: number, c1: string, c2: string, content: Cell, rowSpan = 1): void {
    const idx = this.range(c1, c2);
    if (idx.length === 0) return;
    const first = idx[0]!;
    const last = idx[idx.length - 1]!;
    const cell: Cell = { ...content, border: [false, false, false, false] };
    if (last > first) cell.colSpan = last - first + 1;
    if (rowSpan > 1) cell.rowSpan = rowSpan;
    for (let rr = r; rr < r + rowSpan; rr++) {
      for (let k = first; k <= last; k++) {
        if (rr !== r || k !== first) this.body[rr]![k] = {}; // pdfmake's placeholder for spanned cells
        this.owner[rr]![k] = first;
      }
    }
    this.body[r]![first] = cell;
  }

  private anchor(r: number, k: number): Cell {
    let rr = r;
    // A rowSpan cell lives on its first row; walk up to it.
    while (rr > 0 && this.body[rr]![this.owner[rr]![k]!]!.text === undefined && this.owner[rr - 1]![k] === this.owner[rr]![k]) rr--;
    const cell = this.body[rr]![this.owner[rr]![k]!]!;
    cell.border ??= [false, false, false, false];
    return cell;
  }

  /** Line under row r, across columns c1..c2. */
  hline(r: number, c1 = 'B', c2 = 'L'): void {
    // On a merged cell the line covers the whole merge; the layouts only merge where that is wanted.
    for (const k of this.range(c1, c2)) this.anchor(r, k).border![3] = true;
  }

  /** Line on the right-hand side of column c, rows r1..r2 (skipped inside merged cells). */
  vline(c: string, r1: number, r2: number): void {
    const k = this.cols.indexOf(c);
    if (k < 0) return;
    for (let r = r1; r <= r2; r++) {
      const next = this.owner[r]![k + 1];
      if (next !== undefined && next === this.owner[r]![k]) continue; // inside a merged cell
      this.anchor(r, k).border![2] = true;
    }
  }

  /** Line along the top of the table. */
  topEdge(): void {
    for (const k of this.cols.keys()) this.anchor(0, k).border![1] = true;
  }

  /** Line on the left edge of the table, rows r1..r2. */
  leftEdge(r1: number, r2: number): void {
    for (let r = r1; r <= r2; r++) this.anchor(r, 0).border![0] = true;
  }

  /** Line on the right edge of the table, rows r1..r2. */
  rightEdge(r1: number, r2: number): void {
    this.vline(this.cols[this.cols.length - 1]!, r1, r2);
  }
}

// ---------------------------------------------------------------------------------------

interface LayoutOptions {
  scale: number;
  /** Height of the empty row under the items (fills the page like the Excel copy's blank rows). */
  fillerHeight: number;
}

/** The pdfmake document for one layout attempt. Exported for tests. */
export function invoiceDocDefinition(input: InvoiceSheetInput, totals: DocumentTotals, opts: LayoutOptions): Record<string, unknown> {
  const s = opts.scale;
  const fs = BASE_FONT * s;
  const { label } = TITLES[input.docType];
  const title = titleOf(input);
  const cols = COLUMN_UNITS.filter(([c]) => input.showDiscount || c !== 'H');
  const unitTotal = cols.reduce((sum, [, u]) => sum + u, 0);
  // pdfmake adds the cell padding on top of each width, so subtract it here.
  const pad = 2 * s;
  const widths = cols.map(([, u]) => (u / unitTotal) * CONTENT_WIDTH - 2 * pad);
  const letters = cols.map(([c]) => c);
  const t = (text: string | number, style: Record<string, unknown> = {}): Cell => ({ text: pdfSafeText(String(text)), ...style });
  const bold = { bold: true };
  const times = { font: 'Times' };
  const money = (paise: number, style: Record<string, unknown> = {}) => t(formatINR(paise), { alignment: 'right', ...style });

  // ---------- Header (Excel rows 1–16) ----------
  const head = new Grid(letters);
  const addressLines = input.firm.address.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  let r = head.addRow();
  head.put(r, 'B', 'L', t(input.firm.legalName.toUpperCase(), { ...bold, ...times, fontSize: 20 * s, alignment: 'center' }));
  const headerLines: [string, Record<string, unknown>][] = [
    [addressLines[0] ?? '', {}],
    [addressLines.slice(1).join(', '), {}],
    [input.firm.phone ? `MOBILE NO. ${input.firm.phone}` : '', { ...bold, ...times }],
    [`GSTIN NO. ${input.firm.gstin}`, bold],
  ];
  for (const [text, style] of headerLines.filter(([text]) => text)) { // no gap for a one-line address
    r = head.addRow();
    head.put(r, 'B', 'L', t(text, { alignment: 'center', ...style }));
  }
  const gstinRow = r;
  head.hline(gstinRow);
  const gapRow = head.addRow(4 * s);
  head.put(gapRow, 'B', 'L', t('', { fontSize: 1 }));
  head.hline(gapRow);
  const titleRow = head.addRow();
  head.put(titleRow, 'B', 'L', t(title, { ...bold, ...times, fontSize: 16 * s, alignment: 'center' }));
  head.hline(titleRow);
  const metaRows: [string, string, string, string, string, string][] = [
    [`${label} No.`, String(input.docNumber), 'PO No.:', input.poNumber ?? '', 'DC No.:', input.dcNumber ?? ''],
    [`${label} Date`, ddmmyyyy(input.docDate), 'PO Date:', ddmmyyyy(input.poDate), 'DC Date:', ddmmyyyy(input.dcDate)],
  ];
  for (const [l1, v1, l2, v2, l3, v3] of metaRows) {
    r = head.addRow();
    head.put(r, 'B', 'C', t(l1, { ...bold, alignment: 'right' }));
    head.put(r, 'D', 'E', t(v1, bold));
    head.put(r, 'F', 'F', t(l2, bold));
    head.put(r, 'G', 'I', t(v2));
    head.put(r, 'J', 'K', t(l3, { ...bold, alignment: 'right' }));
    head.put(r, 'L', 'L', t(v3));
  }
  head.hline(r);
  const partyHead = head.addRow();
  head.put(partyHead, 'C', 'F', t('Details of Receiver / Billed to:', bold));
  head.put(partyHead, 'G', 'L', t('Details of Consignee / Shipped to:', bold));
  const partyBody = head.addRow(Math.max(60 * s, 0));
  head.put(partyBody, 'C', 'F', t(input.billToText));
  head.put(partyBody, 'G', 'L', t(shipToOf(input) ?? ''));
  head.vline('F', partyHead, partyBody);
  head.leftEdge(0, partyBody);
  head.rightEdge(0, partyBody);

  // ---------- Items (Excel row 17 to the totals row) ----------
  const items = new Grid(letters);
  const taxHead = input.taxMode === 'IGST' ? 'IGST' : 'GST';
  const h = items.addRow();
  const headings: [string, string][] = [
    ['B', 'S.No.'], ['C', 'Description'], ['D', 'HSN Code'], ['E', 'Qty'], ['F', 'Rate'], ['G', 'Amount'],
    ['H', 'Disc%'], ['I', 'Gross Amt.'], ['J', taxHead], ['K', `${taxHead} Amt.`], ['L', 'Total Amount'],
  ];
  for (const [c, text] of headings) items.put(h, c, c, t(text, { ...bold, alignment: 'center', fontSize: 8 * s }));
  items.topEdge();
  items.hline(h);

  input.lines.forEach((line, i) => {
    const calc = totals.lines[i]!;
    const row = items.addRow();
    items.put(row, 'B', 'B', t(i + 1, { alignment: 'center' }));
    items.put(row, 'C', 'C', t(line.description));
    items.put(row, 'D', 'D', t(line.hsnSac ?? '', { alignment: 'center', fontSize: 8 * s })); // 8 digits fit the column
    items.put(row, 'E', 'E', t(line.quantity.replace(/,/g, ''), { alignment: 'right' }));
    items.put(row, 'F', 'F', money(parseFixed(line.rate, 2, 'rate')));
    items.put(row, 'G', 'G', money(calc.amountPaise));
    items.put(row, 'H', 'H', t(calc.discountPct ? String(calc.discountPct) : '', { alignment: 'right' }));
    items.put(row, 'I', 'I', money(calc.grossPaise));
    items.put(row, 'J', 'J', t(`${calc.gstRate}%`, { alignment: 'center' }));
    items.put(row, 'K', 'K', money(calc.gstPaise));
    items.put(row, 'L', 'L', money(calc.totalPaise));
  });
  // Empty space under the items, as the Excel copy's blank rows. Sized by buildInvoicePdf.
  const filler = items.addRow(Math.max(0, opts.fillerHeight));
  items.put(filler, 'B', 'B', t('', { fontSize: 1 }));
  items.hline(filler);
  const tot = items.addRow();
  items.put(tot, 'B', 'F', t('TOTAL (in Rupees)', { ...bold, alignment: 'right' }));
  items.put(tot, 'G', 'G', money(totals.amountPaise, bold));
  items.put(tot, 'I', 'I', money(totals.taxablePaise, bold));
  items.put(tot, 'K', 'K', money(totals.gstPaise, bold));
  items.put(tot, 'L', 'L', money(totals.grandTotalPaise, bold));
  items.hline(tot);
  for (const c of ['B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K']) items.vline(c, 0, filler);
  for (const c of ['F', 'G', 'H', 'I', 'J', 'K']) items.vline(c, tot, tot);
  items.leftEdge(0, tot);
  items.rightEdge(0, tot);

  // ---------- Footer (words, bank, signature, tax summary) ----------
  const foot = new Grid(letters);
  const summary: [string, number, number?][] = [
    ['Total Amt Before Tax', totals.taxablePaise, 6.5],
    ['IGST Amount', totals.igstPaise],
    ['CGST Amount', totals.cgstPaise],
    ['SGST Amount', totals.sgstPaise],
    ['Grand Total', totals.grandTotalPaise],
    ['Round-Off', totals.roundedTotalPaise],
  ];
  const rowH = 13 * s;
  const rows = summary.map(() => foot.addRow());
  rows.forEach((row, i) => {
    const [text, paise, size] = summary[i]!;
    foot.put(row, 'J', 'K', t(text, { ...bold, ...(size ? { fontSize: size * s } : {}) }));
    foot.put(row, 'L', 'L', t(`Rs. ${formatINR(paise)}`, { ...bold, alignment: 'right' }));
    if (i < rows.length - 1) foot.hline(row, 'J', 'L');
    foot.heights[row] = i === 0 ? 'auto' : rowH;
  });
  const first = rows[0]!;
  const last = rows[rows.length - 1]!;
  foot.put(first, 'B', 'I', t(`Amount (in words): ${amountInWords(totals.roundedTotalPaise)}`, bold));
  foot.hline(first, 'B', 'I');
  const bank = [
    input.firm.bankName ? `Bank: ${input.firm.bankName}` : '',
    input.firm.bankAccountNo ? `A/C No.: ${input.firm.bankAccountNo}` : '',
    input.firm.bankIfsc ? `IFSC: ${input.firm.bankIfsc}` : '',
  ].filter(Boolean);
  foot.put(first + 1, 'B', 'D', t(bank.join('\n')), rows.length - 1);
  foot.put(first + 1, 'E', 'I', t(`For ${input.firm.legalName.toUpperCase()}`, { ...bold, alignment: 'center' }));
  foot.put(last, 'E', 'I', t('Authorised Signatory', { alignment: 'center' }));
  foot.vline('D', first + 1, last);
  foot.vline('I', first, last);
  foot.vline('K', first, last);
  foot.topEdge(); // also closes the box when the footer starts a new page
  foot.hline(last);
  foot.leftEdge(first, last);
  foot.rightEdge(first, last);

  const thin = 0.5;
  const thick = 1.2;
  const frame = (grid: Grid, topThick: boolean, bottomThick: boolean) => ({
    defaultBorder: false,
    hLineWidth: (i: number) => (i === 0 && topThick) || (i === grid.body.length && bottomThick) ? thick : thin,
    vLineWidth: (i: number) => (i === 0 || i === grid.cols.length ? thick : thin),
    paddingLeft: () => pad,
    paddingRight: () => pad,
    paddingTop: () => 1.5 * s,
    paddingBottom: () => 1.5 * s,
  });
  const table = (grid: Grid, layout: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    table: { widths, heights: grid.heights, body: grid.body, ...extra },
    layout,
  });

  // The outer frame's top line belongs to the header table; draw it on its first row.
  head.topEdge();

  return {
    pageSize: 'A4',
    pageOrientation: 'portrait',
    pageMargins: [MARGIN.side, MARGIN.topBottom, MARGIN.side, MARGIN.topBottom],
    info: { title: `${label} ${input.docNumber}`, creator: 'gst-billing-azure', producer: 'gst-billing-azure' },
    defaultStyle: { font: 'Helvetica', fontSize: fs, lineHeight: 1.1 },
    content: [
      table(head, frame(head, true, false)),
      table(items, frame(items, false, false), { headerRows: 1, dontBreakRows: true }),
      // The footer never splits across pages.
      { stack: [table(foot, frame(foot, false, true))], unbreakable: true },
      { text: ' ', fontSize: 1, id: END_MARKER }, // measured by buildInvoicePdf; prints nothing visible
    ],
  };
}

/** Runs one layout attempt and reports how many pages it took and where the content ended. */
async function attempt(pdfmake: PdfMaker, input: InvoiceSheetInput, totals: DocumentTotals, opts: LayoutOptions) {
  let pages = 1;
  let endTop = 0;
  const def = invoiceDocDefinition(input, totals, opts);
  def.footer = (_current: number, pageCount: number) => {
    pages = pageCount;
    return null;
  };
  def.pageBreakBefore = (node: { id?: string; startPosition?: { top: number }; pageNumbers?: number[] }) => {
    if (node.id === END_MARKER) {
      endTop = node.startPosition?.top ?? 0;
      pages = Math.max(pages, ...(node.pageNumbers ?? [1]));
    }
    return false;
  };
  const data = await pdfmake.createPdf(def).getBuffer();
  return { data: new Uint8Array(data), pages, endTop };
}

/** Builds the invoice PDF: one A4 page when readable, otherwise several pages with repeated headings. */
export async function buildInvoicePdf(input: InvoiceSheetInput, pdfmake: PdfMaker): Promise<InvoicePdf> {
  const totals = calculateDocument(input.lines, { taxMode: input.taxMode, showDiscount: input.showDiscount });
  const fileName = documentFileName(input.docType, input.docNumber, 'pdf');
  const result = (data: Uint8Array, pages: number, scale: number): InvoicePdf => ({ data, fileName, totals, pages, scale });

  for (const scale of SCALES) {
    const probe = await attempt(pdfmake, input, totals, { scale, fillerHeight: 0 });
    if (probe.pages > 1) continue;

    // Fill the free space under the items so the footer lands at the bottom of the page.
    let filler = Math.floor(CONTENT_BOTTOM - probe.endTop - 1);
    while (filler > 0) {
      const final = await attempt(pdfmake, input, totals, { scale, fillerHeight: filler });
      if (final.pages === 1) return result(final.data, 1, scale);
      filler -= 8; // rounding in pdfmake's row heights; give back a little and retry
    }
    return result(probe.data, 1, scale);
  }

  // Too many lines for a readable single page: smallest readable size, as many pages as needed.
  const multi = await attempt(pdfmake, input, totals, { scale: MIN_PDF_SCALE, fillerHeight: 0 });
  return result(multi.data, multi.pages, MIN_PDF_SCALE);
}
