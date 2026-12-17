// Writes sample invoices (fictional data) to api/test-output/ for a visual check:
//   npx tsx scripts/sample-invoice.ts   then open the .xlsx files, or convert with LibreOffice
import { mkdirSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import { buildInvoiceWorkbook } from '../src/lib/excel';
(async () => {
  mkdirSync('test-output', { recursive: true });
  const base = {
    docType: 'INV' as const, docNumber: 101, docDate: '2026-12-16',
    firm: { legalName: 'Demo Electronics', address: 'Plot No. 0, Sample Industrial Estate\nSecunderabad - 500000', phone: '90000 00000', gstin: '36AAAAA0000A1Z5', bankName: 'Sample Bank, Secunderabad', bankAccountNo: '000000000001', bankIfsc: 'SMPL0000001' },
    billToText: 'Example Pharma Pvt Ltd\nGenome Valley, Hyderabad, Telangana\nGSTIN: 36CCCCC2222C1Z5',
    shipToText: 'Example Pharma Pvt Ltd – Unit 2\nPlot 7, Phase II, Genome Valley\nHyderabad, Telangana',
    poNumber: 'PO/EP/4471', poDate: '2026-12-09', dcNumber: '0213', dcDate: '2026-12-15',
    taxMode: 'GST' as const, showDiscount: true,
    lines: [
      { description: 'Supply of digital panel meter 96x96 mm, 3-phase, with RS485 Modbus communication, auxiliary supply 90-270 V AC/DC, including mounting clamps and calibration test certificate', hsnSac: '90303390', quantity: '4', rate: '3850', discountPct: '5', gstRate: 18 },
      { description: 'Repair and recalibration of temperature controller (customer supplied unit, Sl. No. TC-0042)', hsnSac: null, quantity: '2', rate: '1200', gstRate: 18 },
      { description: 'Current transformer 200/5 A, class 1.0', hsnSac: '85043100', quantity: '6', rate: '650', gstRate: 18 },
    ],
  };
  const a = await buildInvoiceWorkbook(base);
  writeFileSync('test-output/sample-gst.xlsx', a.data);
  const b = await buildInvoiceWorkbook({ ...base, taxMode: 'IGST', showDiscount: false, docNumber: 102 });
  writeFileSync('test-output/sample-igst-nodisc.xlsx', b.data);
  const many = Array.from({ length: 45 }, (_, i) => ({ description: `Item ${i + 1} with a moderately long description to test wrapping in the description column`, hsnSac: '85043100', quantity: '1', rate: '100', gstRate: 18 }));
  const c = await buildInvoiceWorkbook({ ...base, lines: many, docNumber: 103 });
  writeFileSync('test-output/sample-45-lines.xlsx', c.data);
  console.log('scale', a.printScale, a.onePage, b.printScale, c.printScale, c.onePage); console.log('totals', a.totals.roundedTotalPaise, b.totals.igstPaise, c.totals.roundedTotalPaise, a.fileName);
})();
