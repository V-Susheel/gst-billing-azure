import ExcelJS from 'exceljs';
import { calculateDocument, type DocumentTotals, type LineInput, type TaxMode } from './money';
import { amountInWords } from './words';

/**
 * Builds the invoice workbook in the same layout as the business's original
 * Excel template (columns B–M, items from row 18, totals and footer below),
 * drawn in code so no real business data lives in the repository.
 *
 * - Cells keep live formulas (with cached results), so edits in Excel recalculate.
 * - J17 switches GST (CGST+SGST) / IGST, exactly like the original sheet.
 * - Disc% (column H) is hidden when discounts are off, as the original does.
 * - Prints on one A4 portrait page: fit to 1 x 1 page, fixed print area.
 *
 * Browser-safe: depends only on exceljs, money.ts and words.ts (used by the demo too).
 */

export type DocType = 'INV' | 'QUO' | 'PRO';

export interface FirmDetails {
  legalName: string;
  address: string; // may contain line breaks
  phone?: string | null;
  gstin: string;
  bankName?: string | null;
  bankAccountNo?: string | null;
  bankIfsc?: string | null;
}

export interface InvoiceSheetInput {
  docType: DocType;
  docNumber: number;
  docDate: string; // YYYY-MM-DD
  firm: FirmDetails;
  billToText: string;
  shipToText?: string | null; // blank = same as billed to
  poNumber?: string | null;
  poDate?: string | null;
  dcNumber?: string | null;
  dcDate?: string | null;
  taxMode: TaxMode;
  showDiscount: boolean;
  lines: LineInput[];
}

export interface InvoiceWorkbook {
  data: Uint8Array;
  fileName: string; // e.g. INV-0101.xlsx
  totals: DocumentTotals;
  /** True when the invoice fits one A4 page at a readable size (>= 60%). */
  onePage: boolean;
  /** Estimated print scale when forced onto one page (1 = 100%). */
  printScale: number;
}

/** Below this scale a one-page print is unreadable, so the invoice flows onto more pages. */
export const MIN_READABLE_SCALE = 0.6;
// A4 portrait minus the margins below, in points; Excel column unit ~ 5.3 pt at Calibri 11.
const PRINTABLE_HEIGHT_PT = (11.69 - 0.8) * 72;
const PRINTABLE_WIDTH_PT = (8.27 - 0.6) * 72;
const PT_PER_WIDTH_UNIT = 5.3;

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const TITLES: Record<DocType, { title: string; label: string }> = {
  INV: { title: 'GST INVOICE', label: 'Invoice' },
  QUO: { title: 'QUOTATION', label: 'Quotation' },
  PRO: { title: 'PROFORMA INVOICE', label: 'Proforma' },
};

// Column widths copied from the original template (Excel character units).
const WIDTHS: Record<string, number> = {
  // D is 9.14, not 9: ExcelJS omits a width equal to its default (9), and Excel then uses 8.43.
  A: 2, B: 5.71, C: 31.29, D: 9.14, E: 5.5, F: 9.29, G: 10.5, H: 6.43, I: 10.5, J: 6, K: 9.5, L: 6.29, M: 8.71,
};

const FIRST_ITEM_ROW = 18;
const BASE_ITEM_ROWS = 39; // rows 18..56 in the original
const ROW_PT = 15;
const DESC_CHARS_PER_LINE = 34; // what fits in column C at Calibri 11

const MONEY = '#,##0.00';
const RUPEE = '[$₹-4009] #,##0.00';
const thin: Partial<ExcelJS.Border> = { style: 'thin' };
const medium: Partial<ExcelJS.Border> = { style: 'medium' };

const toPaise = (paise: number) => paise / 100;

export function documentFileName(docType: DocType, docNumber: number): string {
  return `${docType}-${String(docNumber).padStart(4, '0')}.xlsx`;
}

function ddmmyyyy(iso?: string | null): string {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}

function wrappedLines(text: string, charsPerLine: number): number {
  return text
    .split(/\r?\n/)
    .reduce((n, part) => n + Math.max(1, Math.ceil(part.length / charsPerLine)), 0);
}

export async function buildInvoiceWorkbook(input: InvoiceSheetInput): Promise<InvoiceWorkbook> {
  const totals = calculateDocument(input.lines, { taxMode: input.taxMode, showDiscount: input.showDiscount });
  const { title, label } = TITLES[input.docType];

  const wb = new ExcelJS.Workbook();
  wb.creator = 'gst-billing-azure';
  wb.created = new Date(`${input.docDate}T00:00:00Z`);
  // Formulas are saved with cached results; this makes Excel recalculate on open too
  // (ExcelJS drops a cached result of exactly 0).
  wb.calcProperties.fullCalcOnLoad = true;
  const ws = wb.addWorksheet(label, {
    views: [{ showGridLines: false }],
    properties: { defaultRowHeight: ROW_PT },
  });

  for (const [col, width] of Object.entries(WIDTHS)) ws.getColumn(col).width = width;
  ws.getColumn('H').hidden = !input.showDiscount;

  const font = (bold = false, size = 11, name = 'Calibri'): Partial<ExcelJS.Font> => ({ name, size, bold });
  const put = (
    addr: string,
    value: ExcelJS.CellValue,
    opts: { bold?: boolean; size?: number; fontName?: string; h?: ExcelJS.Alignment['horizontal']; v?: ExcelJS.Alignment['vertical']; wrap?: boolean; fmt?: string } = {},
  ) => {
    const c = ws.getCell(addr);
    c.value = value;
    c.font = font(opts.bold, opts.size, opts.fontName);
    c.alignment = { horizontal: opts.h, vertical: opts.v ?? 'middle', wrapText: opts.wrap };
    if (opts.fmt) c.numFmt = opts.fmt;
    return c;
  };
  const merge = (range: string) => ws.mergeCells(range);

  // ---------- Header (rows 1–9) ----------
  merge('C1:M1');
  put('C1', input.firm.legalName.toUpperCase(), { bold: true, size: 20, fontName: 'Times New Roman', h: 'center' });
  ws.getRow(1).height = 26.2;

  const addressLines = input.firm.address.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const headerLines = [
    addressLines[0] ?? '',
    addressLines.slice(1).join(', '),
    input.firm.phone ? `MOBILE NO. ${input.firm.phone}` : '',
    `GSTIN NO. ${input.firm.gstin}`,
  ];
  headerLines.forEach((text, i) => {
    const r = 2 + i;
    merge(`C${r}:M${r}`);
    put(`C${r}`, text, { h: 'center', bold: i >= 2, fontName: i === 2 ? 'Times New Roman' : 'Calibri' });
  });
  ws.getRow(6).height = 10.5;

  merge('B7:M7');
  put('B7', title, { bold: true, size: 18, fontName: 'Times New Roman', h: 'center' });
  ws.getRow(7).height = 25.5;

  put('C8', `${label} No.`, { bold: true, h: 'right' });
  put('D8', input.docNumber, { bold: true, h: 'left' });
  put('C9', `${label} Date`, { bold: true, h: 'right' });
  merge('D9:E9');
  put('D9', ddmmyyyy(input.docDate), { bold: true, h: 'left' });
  put('F8', 'PO No.:', { bold: true });
  merge('G8:I8');
  put('G8', input.poNumber ?? '', { h: 'left' });
  put('F9', 'PO Date:', { bold: true });
  merge('G9:I9');
  put('G9', ddmmyyyy(input.poDate), { h: 'left' });
  put('K8', 'DC No.:', { bold: true, h: 'right' });
  merge('L8:M8');
  put('L8', input.dcNumber ?? '', { h: 'left' });
  put('K9', 'DC Date:', { bold: true, h: 'right' });
  merge('L9:M9');
  put('L9', ddmmyyyy(input.dcDate), { h: 'left' });

  // ---------- Billed to / Shipped to (rows 10–16) ----------
  merge('C10:F10');
  put('C10', 'Details of Receiver / Billed to:', { bold: true });
  merge('G10:M10');
  put('G10', 'Details of Consignee / Shipped to:', { bold: true });
  const shipTo = input.shipToText?.trim() ? input.shipToText : input.billToText;
  merge('C11:F16');
  put('C11', input.billToText, { v: 'top', h: 'left', wrap: true });
  merge('G11:M16');
  put('G11', shipTo, { v: 'top', h: 'left', wrap: true });
  const addrRows = Math.max(wrappedLines(input.billToText, 48), wrappedLines(shipTo ?? '', 48));
  if (addrRows > 6) {
    for (let r = 11; r <= 16; r++) ws.getRow(r).height = Math.ceil((addrRows * ROW_PT) / 6);
  }

  // ---------- Item table header (row 17) ----------
  const taxHead = input.taxMode === 'IGST' ? 'IGST' : 'GST';
  const heads: [string, string][] = [
    ['B', 'S.No.'], ['C', 'Description'], ['D', 'HSN\nCode'], ['E', 'Qty'], ['F', 'Rate'], ['G', 'Amount'],
    ['H', 'Disc%'], ['I', 'Gross Amt.'], ['J', taxHead], ['K', `${taxHead} Amt.`], ['L', 'Total Amount'],
  ];
  merge('L17:M17');
  for (const [col, text] of heads) put(`${col}17`, text, { bold: true, h: 'center', wrap: true });
  ws.getRow(17).height = 30;

  // ---------- Item rows ----------
  const lineHeights = input.lines.map((l) => {
    const n = wrappedLines(l.description, DESC_CHARS_PER_LINE);
    return n <= 1 ? ROW_PT : n * 14.5 + 1;
  });
  const usedPt = lineHeights.reduce((a, b) => a + b, 0);
  const emptyRows = Math.max(0, Math.floor((BASE_ITEM_ROWS * ROW_PT - usedPt) / ROW_PT));
  const itemRows = input.lines.length + emptyRows;
  const lastItemRow = FIRST_ITEM_ROW + itemRows - 1;

  input.lines.forEach((line, i) => {
    const r = FIRST_ITEM_ROW + i;
    const calc = totals.lines[i]!;
    const qty = Number(line.quantity.replace(/,/g, ''));
    const rate = Number(line.rate.replace(/,/g, ''));
    ws.getRow(r).height = lineHeights[i]!;
    merge(`L${r}:M${r}`);
    put(`B${r}`, i + 1, { h: 'center', v: 'top' });
    put(`C${r}`, line.description, { h: 'left', v: 'top', wrap: true });
    put(`D${r}`, line.hsnSac ?? '', { h: 'center', v: 'top' });
    put(`E${r}`, qty, { h: 'right', v: 'top' });
    put(`F${r}`, rate, { h: 'right', v: 'top', fmt: MONEY });
    put(`G${r}`, { formula: `ROUND(E${r}*F${r},2)`, result: toPaise(calc.amountPaise) }, { h: 'right', v: 'top', fmt: MONEY });
    put(`H${r}`, input.showDiscount && calc.discountPct ? calc.discountPct : null, { h: 'right', v: 'top' });
    put(`I${r}`, { formula: `ROUND(G${r}-G${r}*H${r}/100,2)`, result: toPaise(calc.grossPaise) }, { h: 'right', v: 'top', fmt: MONEY });
    put(`J${r}`, calc.gstRate / 100, { h: 'center', v: 'top', fmt: Number.isInteger(calc.gstRate) ? '0%' : '0.00%' });
    put(`K${r}`, { formula: `ROUND(I${r}*J${r},2)`, result: toPaise(calc.gstPaise) }, { h: 'right', v: 'top', fmt: MONEY });
    put(`L${r}`, { formula: `I${r}+K${r}`, result: toPaise(calc.totalPaise) }, { h: 'right', v: 'top', fmt: MONEY });
  });
  for (let r = FIRST_ITEM_ROW + input.lines.length; r <= lastItemRow; r++) {
    ws.getRow(r).height = ROW_PT;
    merge(`L${r}:M${r}`);
  }

  // ---------- Totals row ----------
  const t = lastItemRow + 1;
  const sum = (col: string, result: number) => ({ formula: `SUM(${col}${FIRST_ITEM_ROW}:${col}${lastItemRow})`, result });
  merge(`B${t}:F${t}`);
  put(`B${t}`, 'TOTAL (in Rupees)', { bold: true, h: 'right' });
  put(`G${t}`, sum('G', toPaise(totals.amountPaise)), { bold: true, h: 'right', fmt: MONEY });
  put(`I${t}`, sum('I', toPaise(totals.taxablePaise)), { bold: true, h: 'right', fmt: MONEY });
  put(`K${t}`, sum('K', toPaise(totals.gstPaise)), { bold: true, h: 'right', fmt: MONEY });
  merge(`L${t}:M${t}`);
  put(`L${t}`, sum('L', toPaise(totals.grandTotalPaise)), { bold: true, h: 'right', fmt: MONEY });
  ws.getRow(t).height = 18;

  // ---------- Footer ----------
  const gap = t + 1;
  ws.getRow(gap).height = 4;
  const f = t + 2; // first footer row
  const summary: [string, ExcelJS.CellValue][] = [
    ['Total Amt Before Tax', { formula: `I${t}`, result: toPaise(totals.taxablePaise) }],
    ['IGST Amount', { formula: `IF($J$17="IGST",K${t},0)`, result: toPaise(totals.igstPaise) }],
    ['CGST Amount', { formula: `IF($J$17="GST",ROUNDUP(K${t}/2,2),0)`, result: toPaise(totals.cgstPaise) }],
    ['SGST Amount', { formula: `IF($J$17="GST",K${t}-L${f + 2},0)`, result: toPaise(totals.sgstPaise) }],
    ['Grand Total', { formula: `L${t}`, result: toPaise(totals.grandTotalPaise) }],
    ['Round-Off', { formula: `ROUND(L${t},0)`, result: toPaise(totals.roundedTotalPaise) }],
  ];
  summary.forEach(([text, value], i) => {
    const r = f + i;
    merge(`J${r}:K${r}`);
    merge(`L${r}:M${r}`);
    put(`J${r}`, text, { bold: true, size: i === 0 ? 9 : 11 });
    put(`L${r}`, value, { bold: true, h: 'right', fmt: RUPEE });
    ws.getRow(r).height = 16.5;
  });
  const last = f + summary.length - 1;

  merge(`B${f}:I${f}`);
  put(`B${f}`, `Amount (in words): ${amountInWords(totals.roundedTotalPaise)}`, { bold: true, h: 'left', wrap: true });
  ws.getRow(f).height = 30;

  const bank = [
    input.firm.bankName ? `Bank: ${input.firm.bankName}` : '',
    input.firm.bankAccountNo ? `A/C No.: ${input.firm.bankAccountNo}` : '',
    input.firm.bankIfsc ? `IFSC: ${input.firm.bankIfsc}` : '',
  ].filter(Boolean);
  merge(`B${f + 1}:D${last}`);
  put(`B${f + 1}`, bank.join('\n'), { v: 'top', h: 'left', wrap: true });
  merge(`E${f + 1}:I${f + 1}`);
  put(`E${f + 1}`, `For ${input.firm.legalName.toUpperCase()}`, { bold: true, h: 'center' });
  merge(`E${last}:I${last}`);
  put(`E${last}`, 'Authorised Signatory', { h: 'center' });

  // ---------- Borders ----------
  // Every line is written on BOTH cells that share the edge (as Excel does when you draw
  // borders by hand). With only one side set, Excel's print preview can drop the line.
  const COLS = 'ABCDEFGHIJKLMN'.split('');
  const next = (c: string) => COLS[COLS.indexOf(c) + 1]!;
  const prev = (c: string) => COLS[COLS.indexOf(c) - 1]!;
  const edge = (addr: string, sides: Partial<ExcelJS.Borders>) => {
    const cell = ws.getCell(addr);
    cell.border = { ...cell.border, ...sides };
  };
  /** Vertical line on the right-hand side of column `c`, rows r1..r2. */
  const vline = (c: string, r1: number, r2: number, style = thin) => {
    for (let r = r1; r <= r2; r++) {
      edge(`${c}${r}`, { right: style });
      edge(`${next(c)}${r}`, { left: style });
    }
  };
  /** Horizontal line under row `r`, columns c1..c2. */
  const hline = (r: number, c1: string, c2: string, style = thin) => {
    for (let c = c1; ; c = next(c)) {
      edge(`${c}${r}`, { bottom: style });
      edge(`${c}${r + 1}`, { top: style });
      if (c === c2) break;
    }
  };

  // Outer frame (medium)
  vline('A', 1, last, medium); // left edge of B
  vline('M', 1, last, medium); // right edge of M
  for (let c = 'B'; ; c = next(c)) {
    edge(`${c}1`, { top: medium });
    edge(`${c}${last}`, { bottom: medium });
    if (c === 'M') break;
  }
  // Header separators
  hline(5, 'B', 'M');
  hline(6, 'B', 'M');
  hline(7, 'B', 'M');
  hline(9, 'B', 'M');
  vline('F', 10, 16); // between billed-to and shipped-to
  hline(16, 'B', 'M');
  // Item table: header row, every column line, totals row
  hline(17, 'B', 'M');
  for (const c of ['B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K']) vline(c, 17, t);
  hline(t - 1, 'B', 'M');
  hline(t, 'B', 'M');
  // Footer: words row, bank | signature | summary, summary row lines
  hline(f, 'B', 'I');
  vline('I', f, last);
  vline('K', f, last);
  vline('D', f + 1, last);
  for (let r = f; r < last; r++) hline(r, 'J', 'M');

  // ---------- Print: one A4 page (or more, only if one page would be unreadable) ----------
  let contentPt = 0;
  for (let r = 1; r <= last; r++) contentPt += ws.getRow(r).height ?? ROW_PT;
  const visibleWidth = Object.entries(WIDTHS)
    .filter(([col]) => col !== 'A' && !(col === 'H' && !input.showDiscount))
    .reduce((w, [, units]) => w + units, 0);
  const printScale = Math.min(1, PRINTABLE_HEIGHT_PT / contentPt, PRINTABLE_WIDTH_PT / (visibleWidth * PT_PER_WIDTH_UNIT));
  const onePage = printScale >= MIN_READABLE_SCALE;

  ws.pageSetup = {
    paperSize: 9, // A4
    orientation: 'portrait',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: onePage ? 1 : 0, // 0 = as many pages as needed, full width
    horizontalCentered: true,
    verticalCentered: false,
    printArea: `B1:M${last}`,
    ...(onePage ? {} : { printTitlesRow: '17:17' }), // repeat column headings on extra pages
    margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 },
  };

  const data = new Uint8Array(await wb.xlsx.writeBuffer());
  return { data, fileName: documentFileName(input.docType, input.docNumber), totals, onePage, printScale: Math.round(printScale * 100) / 100 };
}
