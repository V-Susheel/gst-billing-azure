import { afterEach, describe, expect, it, vi } from 'vitest';
import { demoBackend } from './demo';
import { ApiError, liveBackend, toDetail } from './live';

describe('demo backend', () => {
  it('numbers invoices per firm and year, starting after the sample ones', async () => {
    const b = demoBackend();
    const before = await b.search({ firmId: 1 });
    const saved = await b.createDocument({
      firmId: 1, partyId: 1, docType: 'INV', docDate: before[0]!.doc_date, taxMode: 'GST', showDiscount: false,
      billToText: 'Example Pharma', shipToText: null, poNumber: null, poDate: null, dcNumber: null, dcDate: null,
      notes: null, sourceDocumentId: null,
      lines: [{ description: 'Item', hsnSac: null, quantity: '1', unit: 'NOS', rate: '100', discountPct: null, gstRate: 18, itemId: null }],
    });
    expect(saved.docNumber).toBe(before.length + 101);
    expect(saved.roundedTotal).toBe(118);
    expect((await b.search({ firmId: 2 })).length).toBe(0);
    expect((await b.search({ firmId: 1, q: 'sample labs' })).every((r) => r.party_name === 'Sample Labs LLP')).toBe(true);
  });

  it('prints the chosen bank account, or the default one, and remembers it on the invoice', async () => {
    const b = demoBackend();
    const base = {
      firmId: 1, partyId: 1, docType: 'INV' as const, docDate: '2026-12-18', taxMode: 'GST' as const, showDiscount: false,
      billToText: 'Example Pharma', shipToText: null, poNumber: null, poDate: null, dcNumber: null, dcDate: null,
      notes: null, sourceDocumentId: null,
      lines: [{ description: 'Item', hsnSac: null, quantity: '1', unit: 'NOS', rate: '100', discountPct: null, gstRate: 18, itemId: null }],
    };
    const byDefault = await b.getDocument((await b.createDocument({ ...base, bankAccountId: null })).documentId);
    expect(byDefault).toMatchObject({ bankAccountId: 1, bankAccountNo: '000000000001' });
    const chosen = await b.getDocument((await b.createDocument({ ...base, bankAccountId: 3 })).documentId);
    expect(chosen).toMatchObject({ bankAccountId: 3, bankName: 'Example Bank, Ameerpet', bankIfsc: 'EXMP0000002' });
    await expect(b.createDocument({ ...base, bankAccountId: 2 })).rejects.toThrow(/bank accounts/); // firm 2's account
  });

  it('refuses a duplicate GSTIN, like the database does', async () => {
    const b = demoBackend();
    await expect(b.createParty({ name: 'Copy', gstin: '36CCCCC2222C1Z5', stateCode: null, billingAddress: null, shippingAddress: null, phone: null } as never))
      .rejects.toThrow(/already exists/);
  });
});

describe('demo backend: changing documents', () => {
  const input = (over: Record<string, unknown> = {}) => ({
    firmId: 1, partyId: 1, docType: 'QUO' as const, docDate: '2026-12-18', taxMode: 'GST' as const, showDiscount: false,
    billToText: 'Example Pharma', shipToText: null, poNumber: null, poDate: null, dcNumber: null, dcDate: null,
    notes: null, sourceDocumentId: null, bankAccountId: null,
    lines: [{ description: 'Item', hsnSac: null, quantity: '1', unit: 'NOS', rate: '100', discountPct: null, gstRate: 18, itemId: null }],
    ...over,
  });

  it('edits keep the number, raise the version and keep the old one in the history', async () => {
    const b = demoBackend();
    const { documentId, docNo } = await b.createDocument(input());
    const lines = [{ description: 'Item', hsnSac: null, quantity: '3', unit: 'NOS', rate: '100', discountPct: null, gstRate: 18, itemId: null }];
    expect((await b.updateDocument(documentId, input({ lines }), 1, 'Customer wanted 3')).revision).toBe(2);
    const d = await b.getDocument(documentId);
    expect(d).toMatchObject({ docNo, revision: 2 });
    expect(d.lines[0]!.quantity).toBe('3');
    expect(await b.revisions(documentId)).toMatchObject([{ revision: 1, reason: 'Customer wanted 3', grand_total: 118 }]);
    // A second change based on the old version is refused, so nobody overwrites another change.
    await expect(b.updateDocument(documentId, input(), 1, null)).rejects.toThrow(/changed since you opened it/);
    // The number belongs to FY 2026-27, so the date must stay in it.
    await expect(b.updateDocument(documentId, input({ docDate: '2027-04-02' }), 2, null)).rejects.toThrow(/FY 2026-27/);
  });

  it('cancelling keeps the number and blocks further changes', async () => {
    const b = demoBackend();
    const { documentId } = await b.createDocument(input());
    await b.cancelDocument(documentId, 'Order cancelled', 1);
    const d = await b.getDocument(documentId);
    expect(d).toMatchObject({ status: 'CANCELLED', cancelReason: 'Order cancelled', revision: 2 });
    await expect(b.updateDocument(documentId, input(), 2, null)).rejects.toThrow(/cancelled/);
    await expect(b.createDocument(input({ docType: 'INV', sourceDocumentId: documentId }))).rejects.toThrow(/cancelled/);
  });

  it('converts a quotation to a proforma and an invoice, never backwards', async () => {
    const b = demoBackend();
    const quo = await b.createDocument(input());
    const inv = await b.createDocument(input({ docType: 'INV', sourceDocumentId: quo.documentId }));
    expect((await b.getDocument(inv.documentId)).sourceDocNo).toBe(quo.docNo);
    expect((await b.getDocument(quo.documentId)).convertedTo).toBe(inv.docNo);
    await expect(b.createDocument(input({ docType: 'QUO', sourceDocumentId: inv.documentId }))).rejects.toThrow(/cannot be converted/);
  });
});

describe('live backend', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('waits and retries while the database wakes up, then carries on', async () => {
    const waking: boolean[] = [];
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 'DB_WAKING' }), { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 'DB_WAKING' }), { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify([{ firm_id: 1 }]), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const b = liveBackend({ baseUrl: 'https://api.example/api', token: async () => 't0k', onWaking: (w) => waking.push(w), retryDelayMs: 1 });
    expect(await b.firms()).toEqual([{ firm_id: 1 }]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[0]![1].headers.Authorization).toBe('Bearer t0k');
    expect(waking).toEqual([true, true, false]);
  });

  it('passes field errors from a 400 to the page', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'Please check', fields: [{ path: 'docDate', message: 'Use YYYY-MM-DD' }] }), { status: 400 })));
    const b = liveBackend({ baseUrl: 'https://api.example/api', token: async () => 't' });
    const err = await b.me().catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.fields).toEqual([{ path: 'docDate', message: 'Use YYYY-MM-DD' }]);
  });

  it('maps a saved document from the database row', () => {
    const d = toDetail({
      document_id: 4, doc_no: 'INV/2026-27/0104', doc_number: 104, doc_type: 'INV', doc_date: '2026-12-16T00:00:00.000Z',
      firm_id: 1, party_id: 1, party_name: 'Example Pharma', tax_mode: 'GST', show_discount: true, bill_to_text: 'X',
      ship_to_text: null, po_number: null, po_date: null, dc_number: null, dc_date: null, status: 'ISSUED',
      bank_account_id: 7, bank_name: 'Sample Bank', bank_account_no: '0001', bank_ifsc: 'SMPL0000001',
      revision: 3, source_document_id: 2, source_doc_no: 'QUO/2026-27/0007', firm_legal_name: 'Demo Instruments',
      firm_address: 'Plot 1', firm_phone: null, firm_gstin: '36AAAAA0000A1Z5',
      lines: [{ description: 'Meter', hsn_sac: null, quantity: 2.5, unit: 'NOS', rate: 3850, discount_pct: 0, gst_rate: 18, item_id: null }],
    });
    expect(d).toMatchObject({ docDate: '2026-12-16', shipToText: '', poDate: '', bankAccountId: 7, bankIfsc: 'SMPL0000001' });
    expect(d).toMatchObject({ revision: 3, sourceDocumentId: 2, sourceDocNo: 'QUO/2026-27/0007', letterhead: { legalName: 'Demo Instruments', phone: null } });
    expect(d.lines[0]).toMatchObject({ quantity: '2.5', rate: '3850.00', discountPct: '', hsnSac: '' });
  });
});
