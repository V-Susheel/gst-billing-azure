import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { buildInvoiceWorkbook, documentFileName, type InvoiceSheetInput } from '../src/lib/excel';
import { invoiceBlobPath } from '../src/lib/blob';

// Fictional data only.
const sample: InvoiceSheetInput = {
  docType: 'INV',
  docNumber: 101,
  docDate: '2026-12-16',
  firm: {
    legalName: 'Demo Electronics',
    address: 'Plot No. 0, Sample Industrial Estate\nSecunderabad - 500000',
    phone: '90000 00000',
    gstin: '36AAAAA0000A1Z5',
    bankName: 'Sample Bank',
    bankAccountNo: '000000000001',
    bankIfsc: 'SMPL0000001',
  },
  billToText: 'Example Pharma Pvt Ltd\nHyderabad',
  shipToText: null,
  poNumber: 'PO/EP/4471',
  poDate: '2026-12-09',
  taxMode: 'GST',
  showDiscount: true,
  lines: [
    { description: 'Digital panel meter 96x96 mm, 3-phase, RS485 Modbus, aux supply 90-270 V AC/DC, with mounting clamps and test certificate', hsnSac: '90303390', quantity: '4', rate: '3850', discountPct: '5', gstRate: 18 },
    { description: 'Repair and recalibration of temperature controller', hsnSac: null, quantity: '2', rate: '1200', gstRate: 18 },
    { description: 'Current transformer 200/5 A', hsnSac: '85043100', quantity: '6', rate: '650', gstRate: 18 },
  ],
};

async function open(input: InvoiceSheetInput) {
  const book = await buildInvoiceWorkbook(input);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(book.data as unknown as ArrayBuffer);
  const ws = wb.worksheets[0]!;
  const find = (text: string) => {
    let hit: ExcelJS.Cell | undefined;
    ws.eachRow((row) => row.eachCell((c) => { if (!hit && c.value === text) hit = c; }));
    if (!hit) throw new Error(`"${text}" not found`);
    return hit;
  };
  const valueRight = (label: string) => {
    const c = find(label);
    const v = ws.getCell(`L${c.row}`).value as ExcelJS.CellFormulaValue;
    expect(v.formula).toBeTruthy();
    return v.result ?? 0; // a cached 0 is not written; Excel recalculates on open (fullCalcOnLoad)
  };
  return { book, ws, find, valueRight };
}

describe('buildInvoiceWorkbook', () => {
  it('lays out the header and table like the original template', async () => {
    const { ws, book } = await open(sample);
    expect(ws.getCell('C1').value).toBe('DEMO ELECTRONICS');
    expect(ws.getCell('C5').value).toBe('GSTIN NO. 36AAAAA0000A1Z5');
    expect(ws.getCell('B7').value).toBe('GST INVOICE');
    expect(ws.getCell('D8').value).toBe(101);
    expect(ws.getCell('D9').value).toBe('16.12.2026');
    expect(ws.getCell('J17').value).toBe('GST');
    expect(ws.getCell('C18').value).toMatch(/^Digital panel meter/);
    expect(ws.getCell('D19').value).toBe(''); // HSN left blank by the user
    expect(ws.getCell('G11').value).toBe(sample.billToText); // shipped-to defaults to billed-to
    expect(book.fileName).toBe('INV-0101.xlsx');
  });

  it('marks a cancelled document in the title', async () => {
    const { ws } = await open({ ...sample, cancelled: true });
    expect(ws.getCell('B7').value).toBe('GST INVOICE (CANCELLED)');
  });

  it('leaves no gap in the header when the address is one line', async () => {
    const { ws } = await open({ ...sample, firm: { ...sample.firm, address: 'Plot 1, Sample Estate, Hyderabad' } });
    expect(ws.getCell('C2').value).toBe('Plot 1, Sample Estate, Hyderabad');
    expect(ws.getCell('C3').value).toBe('MOBILE NO. 90000 00000');
    expect(ws.getCell('C4').value).toBe('GSTIN NO. 36AAAAA0000A1Z5');
    expect(ws.getRow(5).height).toBe(4);
  });

  it('keeps live formulas with correct cached results', async () => {
    const { ws } = await open(sample);
    expect(ws.getCell('G18').value).toEqual({ formula: 'ROUND(E18*F18,2)', result: 15400 });
    expect(ws.getCell('I18').value).toEqual({ formula: 'ROUND(G18-G18*H18/100,2)', result: 14630 });
    expect((ws.getCell('K18').value as ExcelJS.CellFormulaValue).result).toBe(2633.4);
    expect(ws.getCell('J18').value).toBe(0.18);
    expect(ws.getCell('J18').numFmt).toBe('0%');
  });

  it('shows the same totals as the saved invoice (CGST + SGST)', async () => {
    const { valueRight, find } = await open(sample);
    expect(valueRight('Total Amt Before Tax')).toBe(20930);
    expect(valueRight('IGST Amount')).toBe(0);
    expect(valueRight('CGST Amount')).toBe(1883.7);
    expect(valueRight('SGST Amount')).toBe(1883.7);
    expect(valueRight('Grand Total')).toBe(24697.4);
    expect(valueRight('Round-Off')).toBe(24697);
    expect(find('Amount (in words): Rupees Twenty Four Thousand Six Hundred Ninety Seven Only')).toBeDefined();
  });

  it('switches the header and summary for IGST and hides Disc% when discounts are off', async () => {
    const { ws, valueRight } = await open({ ...sample, taxMode: 'IGST', showDiscount: false });
    expect(ws.getCell('J17').value).toBe('IGST');
    expect(ws.getCell('K17').value).toBe('IGST Amt.');
    expect(ws.getColumn('H').hidden).toBe(true);
    expect(valueRight('IGST Amount')).toBe(3906);
    expect(valueRight('CGST Amount')).toBe(0);
    expect(valueRight('Round-Off')).toBe(25606);
  });

  it('shows Disc% when discounts are on', async () => {
    const { ws } = await open(sample);
    expect(ws.getColumn('H').hidden).toBe(false);
    expect(ws.getCell('H18').value).toBe(5);
  });

  it('labels quotations and proformas correctly', async () => {
    const q = await open({ ...sample, docType: 'QUO', docNumber: 7 });
    expect(q.ws.getCell('B7').value).toBe('QUOTATION');
    expect(q.ws.getCell('C8').value).toBe('Quotation No.');
    expect(q.book.fileName).toBe('QUO-0007.xlsx');
    const p = await open({ ...sample, docType: 'PRO' });
    expect(p.ws.getCell('B7').value).toBe('PROFORMA INVOICE');
  });

  it('stores every table line on both neighbouring cells, with a medium outer frame', async () => {
    const { ws } = await open(sample);
    // Amount | Disc% (the line Excel's preview dropped when only one side was set)
    expect(ws.getCell('G20').border?.right?.style).toBe('thin');
    expect(ws.getCell('H20').border?.left?.style).toBe('thin');
    // Outer frame on both sides of the left and right edges
    for (const r of [2, 20, 40]) {
      expect(ws.getCell(`B${r}`).border?.left?.style).toBe('medium');
      expect(ws.getCell(`A${r}`).border?.right?.style).toBe('medium');
      expect(ws.getCell(`M${r}`).border?.right?.style).toBe('medium');
      expect(ws.getCell(`N${r}`).border?.left?.style).toBe('medium');
    }
  });

  it('keeps the HSN column width (ExcelJS drops a width of exactly 9)', async () => {
    const { ws } = await open(sample);
    expect(ws.getColumn('D').width).toBeCloseTo(9.14, 2);
  });

  it('grows the row for a long description', async () => {
    const { ws } = await open(sample);
    expect(ws.getRow(18).height).toBeGreaterThan(30);
    expect(ws.getRow(20).height).toBe(15);
  });

  it('asks Excel to recalculate formulas when the file is opened', async () => {
    const { book } = await open(sample);
    const workbookXml = await (await JSZip.loadAsync(book.data)).file('xl/workbook.xml')!.async('string');
    expect(workbookXml).toMatch(/<calcPr[^>]*fullCalcOnLoad="1"/);
  });

  it('prints a normal invoice on one A4 page', async () => {
    const { ws, book } = await open(sample);
    expect(book.onePage).toBe(true);
    expect(book.printScale).toBeGreaterThanOrEqual(0.6);
    expect(ws.pageSetup.paperSize).toBe(9);
    expect(ws.pageSetup.orientation).toBe('portrait');
    expect(ws.pageSetup.fitToPage).toBe(true);
    expect(ws.pageSetup.fitToWidth).toBe(1);
    expect(ws.pageSetup.fitToHeight).toBe(1);
    expect(ws.pageSetup.printArea).toMatch(/^B1:M\d+$/);
  });

  it('lets a very long invoice flow onto more pages instead of shrinking it unreadably', async () => {
    const lines = Array.from({ length: 45 }, (_, i) => ({
      description: `Item ${i + 1} with a moderately long description to test wrapping in the description column`,
      hsnSac: '85043100', quantity: '1', rate: '100', gstRate: 18,
    }));
    const { ws, book } = await open({ ...sample, lines });
    expect(book.onePage).toBe(false);
    expect(ws.pageSetup.fitToHeight).toBe(0);
    expect(book.totals.roundedTotalPaise).toBe(531_000);
  });

  it('extends the table when there are more lines than the template rows', async () => {
    const lines = Array.from({ length: 42 }, (_, i) => ({ description: `Item ${i + 1}`, quantity: '1', rate: '10', gstRate: 5 }));
    const { ws } = await open({ ...sample, lines });
    expect(ws.getCell('C59').value).toBe('Item 42');
    expect(ws.getCell('B60').value).toBe('TOTAL (in Rupees)');
  });
});

describe('file names and paths', () => {
  it('pads numbers and builds the blob path', () => {
    expect(documentFileName('INV', 5)).toBe('INV-0005.xlsx');
    expect(documentFileName('INV', 12345)).toBe('INV-12345.xlsx');
    expect(invoiceBlobPath('demo-electronics', '2026-27', 'INV-0101.xlsx')).toBe('demo-electronics/2026-27/INV-0101.xlsx');
  });

  it('refuses unexpected path parts', () => {
    expect(() => invoiceBlobPath('../etc', '2026-27', 'INV-0101.xlsx')).toThrow();
    expect(() => invoiceBlobPath('demo', '2026', 'INV-0101.xlsx')).toThrow();
    expect(() => invoiceBlobPath('demo', '2026-27', '../x.xlsx')).toThrow();
  });
});
