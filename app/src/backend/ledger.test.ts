import { describe, expect, it } from 'vitest';
import { demoBackend } from './demo';

const pay = (over: Record<string, unknown>) => ({
  firmId: 1, partyId: 2, direction: 'RECEIVED' as const, paymentDate: '2026-12-19', amount: '0', tdsAmount: '0',
  mode: 'NEFT' as const, reference: null, notes: null, allocations: [], ...over,
});

describe('demo ledger', () => {
  it('settles an invoice with payment + TDS and marks it Paid', async () => {
    const b = demoBackend();
    const [open] = await b.openItems(1, 2, 'RECEIVED'); // Sample Labs' invoice, ₹ 27,612
    expect(open?.due).toBe(27612);
    await b.recordPayment(pay({ amount: '27059.76', tdsAmount: '552.24', allocations: [{ id: open!.id, amount: '27612' }] }));
    expect(await b.openItems(1, 2, 'RECEIVED')).toEqual([]);
    const [row] = await b.search({ firmId: 1, q: 'sample labs' });
    expect(row).toMatchObject({ payment_status: 'PAID', due_amount: 0 });
  });

  it('keeps an advance and lets it be used later; voiding puts the invoice back to Pending', async () => {
    const b = demoBackend();
    const { paymentId, advancePaise } = await b.recordPayment(pay({ amount: '10000' }));
    expect(advancePaise).toBe(10_000_00);
    const [open] = await b.openItems(1, 2, 'RECEIVED');
    await b.allocatePayment(paymentId, [{ id: open!.id, amount: '10000' }]);
    expect((await b.search({ firmId: 1, q: 'sample labs' }))[0]).toMatchObject({ payment_status: 'PART_PAID', due_amount: 17612 });
    await expect(b.allocatePayment(paymentId, [{ id: open!.id, amount: '1' }])).rejects.toThrow(/more than the payment/);
    await b.voidPayment(paymentId, 'Entered twice');
    expect((await b.search({ firmId: 1, q: 'sample labs' }))[0]).toMatchObject({ payment_status: 'PENDING' });
  });

  it('refuses to settle more than is due, and to cancel an invoice that has payments', async () => {
    const b = demoBackend();
    const [open] = await b.openItems(1, 1, 'RECEIVED'); // the sample invoice already has ₹ 15,000 received
    await expect(b.recordPayment(pay({ partyId: 1, amount: '50000', allocations: [{ id: open!.id, amount: '50000' }] })))
      .rejects.toThrow(/still due/);
    const doc = await b.getDocument(open!.id);
    await expect(b.cancelDocument(doc.documentId, 'Test', doc.revision)).rejects.toThrow(/Void those payments first/);
  });

  it('shows balances and a running statement, suppliers as Cr', async () => {
    const b = demoBackend();
    const fy = (await b.payments({ firmId: 1 }))[0]!.payment_date;
    const year = `${Number(fy.slice(0, 4)) - (Number(fy.slice(5, 7)) < 4 ? 1 : 0)}`;
    const fyLabel = `${year}-${String((Number(year) + 1) % 100).padStart(2, '0')}`;
    const rows = await b.outstanding(1, fyLabel);
    const supplier = rows.find((r) => r.party_name === 'Example Components Pvt Ltd')!;
    expect(supplier.closing_balance).toBe(-6800); // bill 11,800 − paid 5,000: the firm owes them
    const st = await b.statement(1, 1, fyLabel);
    expect(st.rows.at(-1)?.balancePaise).toBe(st.closingPaise);
    expect(st.rows.map((r) => r.kind)).toEqual(['INVOICE', 'RECEIPT']);
  });
});
