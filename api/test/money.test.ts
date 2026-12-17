import { describe, expect, it } from 'vitest';
import { calculateDocument, formatINR, parseFixed, type LineInput } from '../src/lib/money';

// The sample invoice shown in the design (same numbers as the Excel template would give).
const sample: LineInput[] = [
  { description: 'Digital panel meter 96x96 mm, RS485', hsnSac: '90303390', quantity: '4', rate: '3850', discountPct: '5', gstRate: 18 },
  { description: 'Repair and recalibration of temperature controller', hsnSac: null, quantity: '2', rate: '1,200', gstRate: 18 },
  { description: 'Current transformer 200/5 A', hsnSac: '85043100', quantity: '6', rate: '650', gstRate: 18 },
];

describe('calculateDocument', () => {
  it('matches the Excel template for the sample invoice (CGST + SGST)', () => {
    const t = calculateDocument(sample, { taxMode: 'GST', showDiscount: true });
    expect(t.lines.map((l) => l.amountPaise)).toEqual([1_540_000, 240_000, 390_000]);
    expect(t.lines[0]!.grossPaise).toBe(1_463_000); // 15,400 - 5%
    expect(t.lines[0]!.gstPaise).toBe(263_340); // 2,633.40
    expect(t.amountPaise).toBe(2_170_000); // 21,700.00
    expect(t.taxablePaise).toBe(2_093_000); // Total Amt Before Tax 20,930.00
    expect(t.gstPaise).toBe(376_740); // 3,767.40
    expect(t.cgstPaise).toBe(188_370);
    expect(t.sgstPaise).toBe(188_370);
    expect(t.igstPaise).toBe(0);
    expect(t.grandTotalPaise).toBe(2_469_740); // 24,697.40
    expect(t.roundedTotalPaise).toBe(2_469_700); // Round-Off 24,697.00
    expect(t.roundOffPaise).toBe(-40);
  });

  it('puts all tax in IGST for an inter-state invoice', () => {
    const t = calculateDocument(sample, { taxMode: 'IGST', showDiscount: true });
    expect(t.igstPaise).toBe(376_740);
    expect(t.cgstPaise + t.sgstPaise).toBe(0);
  });

  it('ignores Disc% when the discount column is hidden', () => {
    const t = calculateDocument(sample, { taxMode: 'GST', showDiscount: false });
    expect(t.taxablePaise).toBe(t.amountPaise);
    expect(t.taxablePaise).toBe(2_170_000);
  });

  it('splits an odd paisa of GST so CGST + SGST still equals total GST', () => {
    const t = calculateDocument(
      [{ description: 'x', quantity: '1', rate: '10.05', gstRate: 5 }], // GST = 0.5025 -> 0.50
      { taxMode: 'GST', showDiscount: false },
    );
    const odd = calculateDocument(
      [{ description: 'x', quantity: '1', rate: '10.10', gstRate: 5 }], // GST = 0.505 -> 0.51
      { taxMode: 'GST', showDiscount: false },
    );
    expect(t.cgstPaise + t.sgstPaise).toBe(t.gstPaise);
    expect(odd.gstPaise).toBe(51);
    expect(odd.cgstPaise).toBe(26);
    expect(odd.sgstPaise).toBe(25);
  });

  it('handles fractional quantities without floating-point drift', () => {
    const t = calculateDocument(
      [{ description: 'Cable', quantity: '2.5', rate: '0.1', gstRate: 18 }, { description: 'Cable', quantity: '0.2', rate: '0.1', gstRate: 18 }],
      { taxMode: 'GST', showDiscount: false },
    );
    expect(t.amountPaise).toBe(27); // 0.25 + 0.02
  });

  it('rounds the payable amount half up, like Excel ROUND', () => {
    const t = calculateDocument([{ description: 'x', quantity: '1', rate: '100.50', gstRate: 0 }], {
      taxMode: 'GST',
      showDiscount: false,
    });
    expect(t.roundedTotalPaise).toBe(10_100);
    expect(t.roundOffPaise).toBe(50);
  });

  it('rejects bad input with a readable message', () => {
    expect(() => calculateDocument([], { taxMode: 'GST', showDiscount: true })).toThrow(/at least one line/);
    expect(() => calculateDocument([{ description: 'x', quantity: '0', rate: '1', gstRate: 18 }], { taxMode: 'GST', showDiscount: true })).toThrow(/more than 0/);
    expect(() => calculateDocument([{ description: 'x', quantity: '1', rate: '1', gstRate: 17 }], { taxMode: 'GST', showDiscount: true })).toThrow(/GST slab/);
    expect(() => calculateDocument([{ description: 'x', quantity: '1', rate: 'abc', gstRate: 18 }], { taxMode: 'GST', showDiscount: true })).toThrow(/not a positive number/);
    expect(() => calculateDocument([{ description: 'x', quantity: '1', rate: '1', discountPct: '120', gstRate: 18 }], { taxMode: 'GST', showDiscount: true })).toThrow(/100%/);
  });
});

describe('parseFixed', () => {
  it('parses Indian-formatted numbers exactly', () => {
    expect(parseFixed('1,23,456.78', 2, 'rate')).toBe(12_345_678);
    expect(parseFixed('7', 3, 'qty')).toBe(7000);
  });
  it('rejects too many decimals', () => {
    expect(() => parseFixed('1.234', 2, 'rate')).toThrow(/2 decimal places/);
  });
});

describe('formatINR', () => {
  it('groups digits the Indian way', () => {
    expect(formatINR(2_469_740)).toBe('24,697.40');
    expect(formatINR(1_234_567_890)).toBe('1,23,45,678.90');
    expect(formatINR(5)).toBe('0.05');
    expect(formatINR(-40)).toBe('-0.40');
  });
});
