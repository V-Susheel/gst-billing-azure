import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderInvoicePdf } from '../src/lib/pdf';
import { invoiceDocDefinition, MIN_PDF_SCALE, pdfSafeText } from '../src/lib/pdf-layout';
import { calculateDocument } from '../src/lib/money';
import type { InvoiceSheetInput } from '../src/lib/invoice';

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

const manyLines = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    description: `Item ${i + 1} with a moderately long description to test wrapping in the description column`,
    hsnSac: '85043100',
    quantity: '1',
    rate: '100',
    gstRate: 18,
  }));

/** Page objects in the PDF itself (PDFKit writes them uncompressed). */
const pageCount = (pdf: Uint8Array) => (Buffer.from(pdf).toString('latin1').match(/\/Type \/Page\b/g) ?? []).length;

/** Every text cell in a pdfmake document definition. */
function texts(def: Record<string, unknown>): string[] {
  const out: string[] = [];
  const walk = (node: unknown) => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === 'object') {
      const o = node as Record<string, unknown>;
      if (typeof o.text === 'string') out.push(o.text);
      Object.values(o).forEach(walk);
    }
  };
  walk(def.content);
  return out;
}

const definition = (input: InvoiceSheetInput) =>
  invoiceDocDefinition(input, calculateDocument(input.lines, input), { scale: 1, fillerHeight: 0 });

describe('invoice PDF', () => {
  it('renders the sample invoice as one A4 page at full size', async () => {
    const pdf = await renderInvoicePdf(sample);
    expect(Buffer.from(pdf.data.subarray(0, 5)).toString()).toBe('%PDF-');
    expect(pdf.fileName).toBe('INV-0101.pdf');
    expect(pdf.pages).toBe(1);
    expect(pageCount(pdf.data)).toBe(1);
    expect(pdf.scale).toBe(1);
    expect(pdf.totals.roundedTotalPaise).toBe(2469700);
  });

  it('shows the same totals, words and tax split as the Excel copy', () => {
    const all = texts(definition(sample));
    expect(all).toContain('TOTAL (in Rupees)');
    expect(all).toContain('24,697.40'); // grand total in the totals row
    expect(all).toContain('Rs. 24,697.00'); // Round-Off line
    expect(all).toContain('Rs. 1,883.70'); // CGST and SGST
    expect(all).toContain('Rs. 0.00'); // IGST
    expect(all).toContain('Amount (in words): Rupees Twenty Four Thousand Six Hundred Ninety Seven Only');
    expect(all).toContain('GST INVOICE');
    expect(all).toContain('16.12.2026');
  });

  it('switches headings to IGST and drops the Disc% column when discounts are off', () => {
    const def = definition({ ...sample, taxMode: 'IGST', showDiscount: false });
    const all = texts(def);
    expect(all).toContain('IGST Amt.');
    expect(all).not.toContain('Disc%');
    const firstTable = (def.content as { table: { widths: number[] } }[])[0]!.table;
    expect(firstTable.widths).toHaveLength(10);
    expect(texts(definition(sample))).toContain('Disc%');
  });

  it('leaves no empty header line when the address is one line', () => {
    const all = texts(definition({ ...sample, firm: { ...sample.firm, address: 'Plot 1, Sample Estate, Hyderabad' } }));
    const i = all.indexOf('Plot 1, Sample Estate, Hyderabad');
    expect(all[i + 1]).toBe('MOBILE NO. 90000 00000');
  });

  it('marks a cancelled document in the title', () => {
    expect(texts(definition({ ...sample, cancelled: true }))).toContain('GST INVOICE (CANCELLED)');
  });

  it('labels quotations and proformas', () => {
    expect(texts(definition({ ...sample, docType: 'QUO' }))).toContain('QUOTATION');
    expect(texts(definition({ ...sample, docType: 'PRO' }))).toContain('Proforma No.');
  });

  it('shrinks a long invoice to stay on one page while it is readable', async () => {
    const pdf = await renderInvoicePdf({ ...sample, lines: manyLines(25) });
    expect(pdf.pages).toBe(1);
    expect(pageCount(pdf.data)).toBe(1);
    expect(pdf.scale).toBeLessThan(1);
    expect(pdf.scale).toBeGreaterThanOrEqual(MIN_PDF_SCALE);
  });

  it('uses more pages rather than unreadable text for the longest invoices', async () => {
    const started = Date.now();
    const pdf = await renderInvoicePdf({ ...sample, lines: manyLines(60) }); // 60 is the most the API accepts
    expect(pdf.scale).toBe(MIN_PDF_SCALE);
    expect(pdf.pages).toBeGreaterThan(1);
    expect(pageCount(pdf.data)).toBe(pdf.pages);
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it('keeps text printable with the standard PDF fonts', () => {
    expect(pdfSafeText('₹ 500')).toBe('Rs. 500');
    expect(pdfSafeText('Unit 2 – Phase “II”')).toBe('Unit 2 – Phase “II”');
    expect(pdfSafeText('తెలుగు')).toBe('??????');
    expect(pdfSafeText('a\r\nb\tc')).toBe('a\nb c');
  });

  it('stays browser-safe: the layout imports nothing from Node or pdfmake', () => {
    const source = readFileSync(join(__dirname, '../src/lib/pdf-layout.ts'), 'utf8');
    const imports = [...source.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
    expect(imports.sort()).toEqual(['./invoice', './money', './words']);
    expect(source).not.toMatch(/\bprocess\.|require\(/);
  });
});
