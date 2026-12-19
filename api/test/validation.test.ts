import { describe, expect, it } from 'vitest';
import { cancelSchema, documentEditSchema, documentSchema, fileQuerySchema, fiscalYearOf, partySchema } from '../src/lib/validation';

const valid = {
  firmId: 1,
  partyId: 1,
  docType: 'INV',
  docDate: '2026-12-16',
  taxMode: 'GST',
  showDiscount: true,
  billToText: 'Example Pharma Pvt Ltd\nHyderabad',
  lines: [{ description: 'Panel meter', hsnSac: '', quantity: '4', rate: '3850', discountPct: '5', gstRate: 18 }],
};

describe('fiscalYearOf', () => {
  it.each([
    ['2026-12-16', '2026-27'],
    ['2027-03-31', '2026-27'],
    ['2027-04-01', '2027-28'],
    ['2099-06-01', '2099-00'],
  ])('%s -> %s', (date, fy) => expect(fiscalYearOf(date)).toBe(fy));
});

describe('documentSchema', () => {
  it('accepts a normal invoice and treats blank HSN as none', () => {
    const doc = documentSchema.parse(valid);
    expect(doc.lines[0]!.hsnSac).toBeNull();
    expect(doc.lines[0]!.unit).toBe('NOS');
  });

  it('accepts a very long description', () => {
    const long = 'x'.repeat(1800);
    expect(() => documentSchema.parse({ ...valid, lines: [{ ...valid.lines[0], description: long }] })).not.toThrow();
  });

  it('rejects a malformed HSN code', () => {
    expect(() => documentSchema.parse({ ...valid, lines: [{ ...valid.lines[0], hsnSac: '12AB' }] })).toThrow(/4, 6 or 8 digits/);
  });

  it('rejects unknown tax modes and missing items', () => {
    expect(() => documentSchema.parse({ ...valid, taxMode: 'VAT' })).toThrow();
    expect(() => documentSchema.parse({ ...valid, lines: [] })).toThrow(/at least one item/);
  });

  it('accepts xlsx or pdf downloads, Excel by default', () => {
    expect(fileQuerySchema.parse({}).format).toBe('xlsx');
    expect(fileQuerySchema.parse({ format: ' PDF ' }).format).toBe('pdf');
    expect(() => fileQuerySchema.parse({ format: 'csv' })).toThrow();
  });

  it('takes a customer\'s state from the GSTIN, or asks for it when there is none', () => {
    expect(partySchema.parse({ name: 'Sample Labs', gstin: '29ddddd3333d1z5' })).toMatchObject({ gstin: '29DDDDD3333D1Z5', stateCode: '29' });
    expect(partySchema.parse({ name: 'Walk-in', gstin: '', stateCode: '36' })).toMatchObject({ gstin: null, stateCode: '36' });
    expect(() => partySchema.parse({ name: 'Walk-in' })).toThrow(/Choose the state/);
    expect(() => partySchema.parse({ name: 'Walk-in', stateCode: '25' })).toThrow(/Choose a state from the list/); // 25 is no longer used
    expect(() => partySchema.parse({ name: 'Bad', gstin: '36ABC' })).toThrow(/GSTIN should look like/);
  });

  it('needs the revision a change was based on, and a reason to cancel', () => {
    expect(() => cancelSchema.parse({ reason: ' ', expectedRevision: 1 })).toThrow(/short reason/);
    expect(cancelSchema.parse({ reason: ' Wrong customer ', expectedRevision: 2 })).toEqual({ reason: 'Wrong customer', expectedRevision: 2 });
    expect(() => documentEditSchema.parse({ expectedRevision: 0 })).toThrow();
  });
});
