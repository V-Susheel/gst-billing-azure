import { describe, expect, it } from 'vitest';
import { allocationProblems, autoAllocate, buildStatement, paymentStatus, toPaise } from '../src/lib/ledger-rules';
import { paymentSchema, purchaseBillSchema } from '../src/lib/validation';

describe('ledger rules', () => {
  it('spreads a payment over the oldest invoices first and leaves the rest as an advance', () => {
    const open = [{ id: 1, duePaise: 10_000_00 }, { id: 2, duePaise: 5_000_00 }, { id: 3, duePaise: 8_000_00 }];
    expect(autoAllocate(12_000_00, open)).toEqual([{ id: 1, paise: 10_000_00 }, { id: 2, paise: 2_000_00 }]);
    expect(autoAllocate(30_000_00, open).reduce((s, a) => s + a.paise, 0)).toBe(23_000_00); // ₹7,000 advance
  });

  it('refuses to settle more than is due, or more than was paid', () => {
    const due = new Map([[1, 10_000_00], [2, 5_000_00]]);
    expect(allocationProblems(15_000_00, [{ id: 1, paise: 10_000_00 }, { id: 2, paise: 5_000_00 }], due)).toEqual([]);
    expect(allocationProblems(15_000_00, [{ id: 2, paise: 6_000_00 }], due)[0]).toMatch(/still due/);
    expect(allocationProblems(9_000_00, [{ id: 1, paise: 10_000_00 }], due)[0]).toMatch(/more than the payment/);
    expect(allocationProblems(9_000_00, [{ id: 9, paise: 1_00 }], due)[0]).toMatch(/not open/);
  });

  it('counts TDS towards settling: ₹1,18,000 invoice, ₹1,15,640 received + ₹2,360 TDS = paid', () => {
    const available = toPaise('115640') + toPaise('2360');
    expect(allocationProblems(available, [{ id: 1, paise: 118_000_00 }], new Map([[1, 118_000_00]]))).toEqual([]);
    expect(paymentStatus(118_000_00, available)).toBe('PAID');
    expect(paymentStatus(118_000_00, 50_000_00)).toBe('PART_PAID');
    expect(paymentStatus(118_000_00, 0)).toBe('PENDING');
  });

  it('builds a statement with a running balance, invoices before payments on the same day', () => {
    const rows = buildStatement(5_000_00, [
      { date: '2026-12-10', kind: 'RECEIPT', ref: 'UTR1', details: 'Received', debitPaise: 0, creditPaise: 20_000_00 },
      { date: '2026-12-10', kind: 'INVOICE', ref: 'INV/2026-27/0101', details: 'Sales invoice', debitPaise: 24_697_00, creditPaise: 0 },
      { date: '2026-12-01', kind: 'PURCHASE', ref: 'S-77', details: 'Purchase bill', debitPaise: 0, creditPaise: 3_000_00 },
    ]);
    expect(rows.map((r) => [r.kind, r.balancePaise])).toEqual([
      ['OPENING', 5_000_00], ['PURCHASE', 2_000_00], ['INVOICE', 26_697_00], ['RECEIPT', 6_697_00],
    ]);
  });

  it('reads amounts the way they are typed', () => {
    expect(toPaise('1,15,640.5')).toBe(115_640_50);
    expect(toPaise(2360)).toBe(2_360_00);
    expect(() => toPaise('12.345')).toThrow();
  });
});

describe('ledger validation', () => {
  const pay = { firmId: 1, partyId: 2, direction: 'RECEIVED', paymentDate: '2026-12-18', amount: '1,15,640', mode: 'NEFT' };
  it('accepts a payment with TDS and allocations', () => {
    const p = paymentSchema.parse({ ...pay, tdsAmount: '2360', allocations: [{ id: 5, amount: '118000' }] });
    expect(p).toMatchObject({ amount: '115640', tdsAmount: '2360', allocations: [{ id: 5, amount: '118000' }] });
  });
  it('refuses zero amounts, unknown modes and TDS on payments made', () => {
    expect(() => paymentSchema.parse({ ...pay, amount: '0' })).toThrow(/more than zero/);
    expect(() => paymentSchema.parse({ ...pay, mode: 'BITCOIN' })).toThrow();
    expect(() => paymentSchema.parse({ ...pay, direction: 'PAID', tdsAmount: '10' })).toThrow(/TDS applies/);
  });
  it('needs a supplier bill number for a purchase bill', () => {
    expect(() => purchaseBillSchema.parse({ firmId: 1, partyId: 2, supplierBillNo: ' ', billDate: '2026-12-01', taxableAmount: '100', gstAmount: '18' }))
      .toThrow(/bill number/);
  });
});
