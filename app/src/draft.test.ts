import { describe, expect, it } from 'vitest';
import { applyItem, billToFor, emptyLine, liveTotals, newDraft, taxModeFor, toDocumentInput, type Draft } from './draft';
import type { Firm, Item, Party } from './types';

const firm = {
  firm_id: 1, state_code: '36',
  bank_accounts: [
    { bank_account_id: 5, label: 'B', bank_name: 'B', account_no: '2', ifsc: 'SMPL0000001', is_default: false },
    { bank_account_id: 4, label: 'A', bank_name: 'A', account_no: '1', ifsc: 'SMPL0000001', is_default: true },
  ],
} as Firm;
const local: Party = { party_id: 1, name: 'Example Pharma', gstin: '36CCCCC2222C1Z5', state_code: '36', billing_address: 'Hyderabad', shipping_address: null, phone: null };
const outside: Party = { ...local, party_id: 2, gstin: '29DDDDD3333D1Z5', state_code: '29' };

function filled(): Draft {
  const d = newDraft();
  d.partyId = 1;
  d.billToText = billToFor(local);
  d.showDiscount = true;
  d.lines = [
    { ...emptyLine(), description: 'Panel meter', hsnSac: '90303390', quantity: '4', rate: '3850', discountPct: '5' },
    { ...emptyLine(), description: 'Repair', quantity: '2', rate: '1200' },
    { ...emptyLine(), description: 'CT 200/5', hsnSac: '85043100', quantity: '6', rate: '650' },
    emptyLine(),
  ];
  return d;
}

describe('invoice draft', () => {
  it('totals the sample invoice exactly like the API and the Excel copy', () => {
    const { totals } = liveTotals(filled());
    expect(totals?.roundedTotalPaise).toBe(2469700); // ₹ 24,697 — same figure as the API tests
    expect(totals?.cgstPaise).toBe(188370);
  });

  it("starts a new invoice with the firm's default bank account and sends the choice", () => {
    expect(newDraft('INV', firm).bankAccountId).toBe(4);
    const d = filled();
    d.bankAccountId = 5;
    const r = toDocumentInput(d, 1);
    expect('input' in r && r.input.bankAccountId).toBe(5);
  });

  it('picks CGST + SGST for the same state and IGST for another', () => {
    expect(taxModeFor(firm, local)).toBe('GST');
    expect(taxModeFor(firm, outside)).toBe('IGST');
  });

  it('ignores untouched rows and builds the API request', () => {
    const r = toDocumentInput(filled(), 1);
    expect('input' in r && r.input.lines).toHaveLength(3);
    expect('input' in r && r.input.lines[1]?.hsnSac).toBeNull(); // HSN may be blank
  });

  it('reports problems against the right field', () => {
    const d = filled();
    d.partyId = null;
    d.lines[0]!.quantity = 'four';
    d.lines[2]!.hsnSac = '12';
    const r = toDocumentInput(d, 1);
    expect('errors' in r).toBe(true);
    if (!('errors' in r)) return;
    expect(r.errors.partyId).toBe('Choose a customer');
    expect(r.errors[`line:${d.lines[0]!.key}:row`]).toBeTruthy();
    expect(r.errors[`line:${d.lines[2]!.key}:hsnSac`]).toMatch(/4, 6 or 8 digits/);
  });

  it('keeps calculating the good lines while one is incomplete', () => {
    const d = filled();
    d.lines[1]!.rate = 'abc';
    const { totals, lines } = liveTotals(d);
    expect(lines.get(d.lines[1]!.key)?.ok).toBe(false);
    expect(totals?.lines).toHaveLength(2);
  });

  it('fills HSN, rate and GST from a saved item', () => {
    const items: Item[] = [{ item_id: 3, name: 'Calibration service', hsn_sac: '998346', unit: 'NOS', default_rate: 2500, gst_rate: 18 }];
    const l = applyItem({ ...emptyLine(5), description: 'calibration service' }, items);
    expect(l).toMatchObject({ itemId: 3, hsnSac: '998346', rate: '2500', gstRate: 18 });
  });
});
