import { calculateDocument } from '@shared/money';
import { todayIso } from '../draft';
import { documentSchema, fiscalYearOf, partySchema, paymentSchema, purchaseBillSchema } from '@shared/validation';
import { allocationProblems, buildStatement, paymentStatus, toPaise, type LedgerEntry } from '@shared/ledger-rules';
import type { InvoiceSheetInput } from '@shared/invoice';
import type { DocumentInput, PaymentInput, PurchaseBillInput } from '@shared/validation';
import type {
  Backend, DocDetail, DocSummary, Direction, Firm, Item, OutstandingRow, Party, PaymentRow, PurchaseBillRow, Revision, SavedDoc,
} from '../types';

/**
 * The public demo (ADR 0005): the same pages, backed by fictional sample data held in this
 * browser tab only. Nothing is sent anywhere and nothing survives a refresh.
 */

const firms: Firm[] = [
  { firm_id: 1, code: 'demo-instruments', legal_name: 'Demo Instruments', gstin: '36AAAAA0000A1Z5', state_code: '36', address: 'Plot 1, Sample Industrial Estate\nHyderabad, Telangana 500001', phone: '9000000001',
    bank_accounts: [
      { bank_account_id: 1, label: 'Sample Bank, Hyderabad', bank_name: 'Sample Bank, Hyderabad', account_no: '000000000001', ifsc: 'SMPL0000001', is_default: true },
      { bank_account_id: 3, label: 'Example Bank, Ameerpet', bank_name: 'Example Bank, Ameerpet', account_no: '000000000099', ifsc: 'EXMP0000002', is_default: false },
    ] },
  { firm_id: 2, code: 'demo-electronics', legal_name: 'Demo Electronics', gstin: '36BBBBB1111B1Z5', state_code: '36', address: 'Plot 2, Sample Industrial Estate\nHyderabad, Telangana 500001', phone: '9000000002',
    bank_accounts: [{ bank_account_id: 2, label: 'Sample Bank, Hyderabad', bank_name: 'Sample Bank, Hyderabad', account_no: '000000000002', ifsc: 'SMPL0000001', is_default: true }] },
];

const seedParties: Party[] = [
  { party_id: 1, name: 'Example Pharma Pvt Ltd', gstin: '36CCCCC2222C1Z5', state_code: '36', billing_address: 'Genome Valley, Hyderabad, Telangana', shipping_address: null, phone: null },
  { party_id: 3, name: 'Example Components Pvt Ltd', gstin: '36EEEEE4444E1Z5', state_code: '36', billing_address: 'Balanagar, Hyderabad, Telangana', shipping_address: null, phone: null, is_customer: false, is_supplier: true },
  { party_id: 2, name: 'Sample Labs LLP', gstin: '29DDDDD3333D1Z5', state_code: '29', billing_address: 'Whitefield, Bengaluru, Karnataka', shipping_address: 'Unit 4, Peenya, Bengaluru', phone: null },
];

const items: Item[] = [
  { item_id: 1, name: 'Digital pressure gauge 0-10 bar', hsn_sac: '90262000', unit: 'NOS', default_rate: 4500, gst_rate: 18 },
  { item_id: 2, name: 'Temperature transmitter PT100', hsn_sac: '90251990', unit: 'NOS', default_rate: 7800, gst_rate: 18 },
  { item_id: 3, name: 'Calibration service', hsn_sac: '998346', unit: 'NOS', default_rate: 2500, gst_rate: 18 },
];

const PREFIX: Record<string, string> = { INV: 'INV', QUO: 'QUO', PRO: 'PRO' };
const delay = () => new Promise((r) => setTimeout(r, 150)); // feels like a network call

/** Turns a saved document into what the Excel/PDF layouts draw (its own letterhead and bank). */
export function sheetInput(doc: DocDetail): InvoiceSheetInput {
  return {
    docType: doc.docType,
    docNumber: doc.docNumber,
    docDate: doc.docDate,
    cancelled: doc.status === 'CANCELLED',
    firm: {
      legalName: doc.letterhead.legalName,
      address: doc.letterhead.address,
      phone: doc.letterhead.phone,
      gstin: doc.letterhead.gstin,
      bankName: doc.bankName || null,
      bankAccountNo: doc.bankAccountNo || null,
      bankIfsc: doc.bankIfsc || null,
    },
    billToText: doc.billToText,
    shipToText: doc.shipToText || null,
    poNumber: doc.poNumber || null,
    poDate: doc.poDate || null,
    dcNumber: doc.dcNumber || null,
    dcDate: doc.dcDate || null,
    taxMode: doc.taxMode,
    showDiscount: doc.showDiscount,
    lines: doc.lines.map((l) => ({
      description: l.description,
      hsnSac: l.hsnSac || null,
      quantity: l.quantity,
      rate: l.rate,
      discountPct: l.discountPct || null,
      gstRate: l.gstRate,
    })),
  };
}

export function demoBackend(): Backend {
  const parties = [...seedParties];
  const docs: (DocDetail & { grandTotal: number })[] = [];
  const counters = new Map<string, number>();

  const revisions = new Map<number, Revision[]>();
  const CONVERT: Record<string, string[]> = { QUO: ['PRO', 'INV'], PRO: ['INV'], INV: [] };
  const now = () => new Date().toISOString();

  /** The parts of a document that come from what was typed (shared by save and edit). */
  function contents(input: DocumentInput) {
    const party = parties.find((p) => p.party_id === input.partyId);
    if (!party) throw new Error('Choose a customer');
    const totals = calculateDocument(input.lines, input);
    return {
      docDate: input.docDate,
      partyId: input.partyId,
      partyName: party.name,
      taxMode: input.taxMode,
      showDiscount: input.showDiscount,
      billToText: input.billToText ?? '',
      shipToText: input.shipToText ?? '',
      poNumber: input.poNumber ?? '',
      poDate: input.poDate ?? '',
      dcNumber: input.dcNumber ?? '',
      dcDate: input.dcDate ?? '',
      grandTotal: totals.roundedTotalPaise / 100,
      lines: input.lines.map((l) => ({
        description: l.description,
        hsnSac: l.hsnSac ?? '',
        quantity: l.quantity,
        unit: l.unit,
        rate: l.rate,
        discountPct: input.showDiscount ? (l.discountPct ?? '') : '',
        gstRate: l.gstRate,
        itemId: l.itemId ?? null,
      })),
    };
  }

  /** Same rule as the API: the chosen account, or the firm's default, copied onto the document. */
  function bankFor(firmId: number, bankAccountId: number | null | undefined) {
    const firm = firms.find((f) => f.firm_id === firmId);
    const account = firm?.bank_accounts.find((a) => (bankAccountId ? a.bank_account_id === bankAccountId : a.is_default));
    if (bankAccountId && !account) throw new Error("Choose one of this firm's bank accounts");
    return {
      bankAccountId: account?.bank_account_id ?? null,
      bankName: account?.bank_name ?? '',
      bankAccountNo: account?.account_no ?? '',
      bankIfsc: account?.ifsc ?? '',
    };
  }

  function save(raw: DocumentInput): SavedDoc {
    const input = documentSchema.parse(raw);
    const firm = firms.find((f) => f.firm_id === input.firmId)!;
    if (input.sourceDocumentId) {
      const src = docs.find((d) => d.documentId === input.sourceDocumentId);
      if (!src || src.firmId !== input.firmId) throw new Error('The document to convert was not found for this firm');
      if (src.status === 'CANCELLED') throw new Error('A cancelled document cannot be converted');
      if (!CONVERT[src.docType]?.includes(input.docType)) throw new Error(`A ${src.docType} cannot be converted to ${input.docType}`);
    }
    const body = contents(input);
    const bank = bankFor(input.firmId, input.bankAccountId);
    const fy = fiscalYearOf(input.docDate);
    const key = `${input.firmId}/${input.docType}/${fy}`;
    const docNumber = counters.get(key) ?? 101;
    counters.set(key, docNumber + 1);
    const documentId = docs.length + 1;
    const docNo = `${PREFIX[input.docType]}/${fy}/${String(docNumber).padStart(4, '0')}`;
    docs.push({
      ...body,
      ...bank,
      documentId,
      docNo,
      docNumber,
      docType: input.docType,
      firmId: input.firmId,
      status: 'ISSUED',
      revision: 1,
      updatedBy: '',
      updatedAt: '',
      cancelledAt: '',
      cancelledBy: '',
      cancelReason: '',
      sourceDocumentId: input.sourceDocumentId ?? null,
      sourceDocNo: docs.find((d) => d.documentId === input.sourceDocumentId)?.docNo ?? '',
      convertedTo: '',
      amountSettled: null,
      letterhead: { legalName: firm.legal_name, address: firm.address, phone: firm.phone, gstin: firm.gstin },
    });
    return { documentId, docNo, docNumber, fiscalYear: fy, roundedTotal: body.grandTotal };
  }

  /** Locks nothing (one tab), but follows the API's rules for changing a document. */
  function forChange(id: number, expectedRevision: number) {
    const d = find(id);
    if (d.status === 'CANCELLED') throw new Error('This document is cancelled and can no longer be changed');
    if (d.revision !== expectedRevision) throw new Error('This document was changed since you opened it. Open it again.');
    return d;
  }

  function keepRevision(d: (typeof docs)[number], reason: string | null) {
    const list = revisions.get(d.documentId) ?? [];
    list.unshift({ revision: d.revision, changed_by: 'Demo visitor', changed_at: now(), reason, grand_total: d.grandTotal });
    revisions.set(d.documentId, list);
  }

  // Two invoices so the Invoices page isn't empty on a first visit.
  const today = todayIso();
  save({
    firmId: 1, partyId: 1, docType: 'INV', docDate: today, taxMode: 'GST', showDiscount: true,
    billToText: 'Example Pharma Pvt Ltd\nGenome Valley, Hyderabad, Telangana\nGSTIN: 36CCCCC2222C1Z5', shipToText: null,
    poNumber: 'PO/EP/4471', poDate: today, dcNumber: null, dcDate: null, notes: null, sourceDocumentId: null,
    lines: [
      { description: 'Digital pressure gauge 0-10 bar, 100 mm dial, with calibration certificate', hsnSac: '90262000', quantity: '4', unit: 'NOS', rate: '4500', discountPct: '5', gstRate: 18, itemId: 1 },
      { description: 'Calibration service', hsnSac: '998346', quantity: '2', unit: 'NOS', rate: '2500', discountPct: null, gstRate: 18, itemId: 3 },
    ],
  });
  save({
    firmId: 1, partyId: 2, docType: 'INV', docDate: today, taxMode: 'IGST', showDiscount: false,
    billToText: 'Sample Labs LLP\nWhitefield, Bengaluru, Karnataka\nGSTIN: 29DDDDD3333D1Z5', shipToText: 'Sample Labs LLP\nUnit 4, Peenya, Bengaluru',
    poNumber: null, poDate: null, dcNumber: null, dcDate: null, notes: null, sourceDocumentId: null,
    lines: [{ description: 'Temperature transmitter PT100, 4-20 mA output', hsnSac: '90251990', quantity: '3', unit: 'NOS', rate: '7800', discountPct: null, gstRate: 18, itemId: 2 }],
  });

  // ---------- Ledger (Day 7), same rules as the API ----------
  interface DemoPayment {
    id: number; firmId: number; partyId: number; direction: Direction; date: string; amountPaise: number; tdsPaise: number;
    mode: string; reference: string | null; notes: string | null; isVoid: boolean; voidReason: string | null;
    allocations: { id: number; paise: number }[];
  }
  interface DemoBill {
    id: number; firmId: number; partyId: number; billNo: string; date: string; taxablePaise: number; gstPaise: number;
    notes: string | null; isVoid: boolean;
  }
  const payments: DemoPayment[] = [];
  const bills: DemoBill[] = [];
  const openingBalances: { firmId: number; partyId: number; fy: string; paise: number }[] = [];
  const paiseOfDoc = (d: { grandTotal: number }) => Math.round(d.grandTotal * 100);
  const live = () => payments.filter((p) => !p.isVoid);
  const settledDoc = (id: number) =>
    live().filter((p) => p.direction === 'RECEIVED').flatMap((p) => p.allocations).filter((a) => a.id === id).reduce((s, a) => s + a.paise, 0);
  const paidBill = (id: number) =>
    live().filter((p) => p.direction === 'PAID').flatMap((p) => p.allocations).filter((a) => a.id === id).reduce((s, a) => s + a.paise, 0);
  const billTotal = (b: DemoBill) => b.taxablePaise + b.gstPaise;
  const partyName = (id: number) => parties.find((p) => p.party_id === id)?.name ?? '';

  /** What's still due per open invoice / bill of a party, oldest first. */
  function dueItems(firmId: number, partyId: number, direction: Direction) {
    if (direction === 'RECEIVED') {
      return docs
        .filter((d) => d.firmId === firmId && d.partyId === partyId && d.docType === 'INV' && d.status === 'ISSUED')
        .map((d) => ({ id: d.documentId, ref: d.docNo, date: d.docDate, total: paiseOfDoc(d), settled: settledDoc(d.documentId) }))
        .filter((x) => x.total > x.settled)
        .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
    }
    return bills
      .filter((b) => b.firmId === firmId && b.partyId === partyId && !b.isVoid)
      .map((b) => ({ id: b.id, ref: b.billNo, date: b.date, total: billTotal(b), settled: paidBill(b.id) }))
      .filter((x) => x.total > x.settled)
      .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
  }

  function checkAllocations(available: number, firmId: number, partyId: number, direction: Direction, raw: { id: number; amount: string }[]) {
    const allocations = raw.map((a) => ({ id: a.id, paise: toPaise(a.amount) }));
    const due = new Map(dueItems(firmId, partyId, direction).map((x) => [x.id, x.total - x.settled]));
    const problems = allocationProblems(available, allocations, due, direction === 'RECEIVED' ? 'invoice' : 'purchase bill');
    if (problems.length) throw new Error(problems.join('. '));
    return allocations;
  }

  function addPayment(raw: PaymentInput) {
    const input = paymentSchema.parse(raw);
    const amountPaise = toPaise(input.amount);
    const tdsPaise = toPaise(input.tdsAmount);
    const allocations = checkAllocations(amountPaise + tdsPaise, input.firmId, input.partyId, input.direction, input.allocations);
    const p: DemoPayment = {
      id: payments.length + 1, firmId: input.firmId, partyId: input.partyId, direction: input.direction, date: input.paymentDate,
      amountPaise, tdsPaise, mode: input.mode, reference: input.reference ?? null, notes: input.notes ?? null,
      isVoid: false, voidReason: null, allocations,
    };
    payments.push(p);
    return { paymentId: p.id, advancePaise: amountPaise + tdsPaise - allocations.reduce((s, a) => s + a.paise, 0) };
  }

  function addBill(raw: PurchaseBillInput) {
    const input = purchaseBillSchema.parse(raw);
    if (bills.some((b) => !b.isVoid && b.partyId === input.partyId && b.firmId === input.firmId && b.billNo === input.supplierBillNo)) {
      throw new Error('This supplier bill number is already entered for this supplier');
    }
    const b: DemoBill = {
      id: bills.length + 1, firmId: input.firmId, partyId: input.partyId, billNo: input.supplierBillNo, date: input.billDate,
      taxablePaise: toPaise(input.taxableAmount), gstPaise: toPaise(input.gstAmount), notes: input.notes ?? null, isVoid: false,
    };
    bills.push(b);
    return { purchaseBillId: b.id };
  }

  // A part payment, a supplier bill and a payment to the supplier, so the Ledger has something to show.
  addPayment({
    firmId: 1, partyId: 1, direction: 'RECEIVED', paymentDate: today, amount: '15000', tdsAmount: '0', mode: 'NEFT',
    reference: 'UTR 4471-DEMO', notes: null, allocations: [{ id: 1, amount: '15000' }],
  });
  addBill({ firmId: 1, partyId: 3, supplierBillNo: 'EC/2026/118', billDate: today, taxableAmount: '10000', gstAmount: '1800', notes: null });
  addPayment({
    firmId: 1, partyId: 3, direction: 'PAID', paymentDate: today, amount: '5000', tdsAmount: '0', mode: 'UPI',
    reference: 'UPI-DEMO-1', notes: null, allocations: [{ id: 1, amount: '5000' }],
  });

  const find = (id: number) => {
    const d = docs.find((x) => x.documentId === id);
    if (!d) throw new Error('Invoice not found');
    return d;
  };

  return {
    demo: true,
    me: async () => ({ name: 'Demo visitor', username: 'demo' }),
    firms: async () => firms,
    parties: async () => [...parties].sort((a, b) => a.name.localeCompare(b.name)),
    items: async () => items,
    async createParty(raw) {
      await delay();
      const p = partySchema.parse(raw);
      if (p.gstin && parties.some((x) => x.gstin === p.gstin)) throw new Error('A customer with this GSTIN already exists');
      const party: Party = {
        party_id: Math.max(...parties.map((x) => x.party_id)) + 1, name: p.name, gstin: p.gstin, state_code: p.stateCode,
        billing_address: p.billingAddress, shipping_address: p.shippingAddress, phone: p.phone,
        is_customer: p.role === 'CUSTOMER', is_supplier: p.role === 'SUPPLIER',
      };
      parties.push(party);
      return party;
    },
    async createDocument(input) {
      await delay();
      return save(input);
    },
    async search(f) {
      await delay();
      const q = f.q?.trim().toLowerCase();
      return docs
        .filter((d) => d.firmId === f.firmId)
        .filter((d) => !f.fiscalYear || fiscalYearOf(d.docDate) === f.fiscalYear)
        .filter((d) => !f.docType || d.docType === f.docType)
        .filter((d) => !q || d.partyName.toLowerCase().includes(q) || d.docNo.toLowerCase().includes(q) || String(d.grandTotal).includes(q))
        .sort((a, b) => b.docDate.localeCompare(a.docDate) || b.docNumber - a.docNumber)
        .map<DocSummary>((d) => {
          const isInvoice = d.docType === 'INV' && d.status === 'ISSUED';
          const settled = isInvoice ? settledDoc(d.documentId) : 0;
          return {
            document_id: d.documentId, doc_no: d.docNo, doc_number: d.docNumber, doc_type: d.docType,
            doc_date: d.docDate, status: d.status, grand_total: d.grandTotal, party_name: d.partyName,
            amount_settled: isInvoice ? settled / 100 : null,
            due_amount: isInvoice ? (paiseOfDoc(d) - settled) / 100 : null,
            payment_status: isInvoice ? paymentStatus(paiseOfDoc(d), settled) : null,
          };
        })
        .filter((r) => !f.payment || (f.payment === 'DUE' ? r.payment_status === 'PENDING' || r.payment_status === 'PART_PAID' : r.payment_status === f.payment));
    },
    getDocument: async (id) => {
      const d = structuredClone(find(id));
      d.convertedTo = docs.filter((c) => c.sourceDocumentId === id && c.status !== 'CANCELLED').map((c) => c.docNo).join(', ');
      d.amountSettled = d.docType === 'INV' && d.status === 'ISSUED' ? settledDoc(id) / 100 : null;
      return d;
    },
    async updateDocument(id, raw, expectedRevision, changeReason) {
      await delay();
      const input = documentSchema.parse(raw);
      const d = forChange(id, expectedRevision);
      if (fiscalYearOf(input.docDate) !== fiscalYearOf(d.docDate)) {
        throw new Error(`The date must stay within FY ${fiscalYearOf(d.docDate)}, the year this number belongs to`);
      }
      const body = contents(input);
      const settled = settledDoc(id);
      if (settled > 0 && input.partyId !== d.partyId) throw new Error('Payments are recorded against this invoice, so its customer cannot be changed. Void those payments first.');
      if (settled > Math.round(body.grandTotal * 100)) throw new Error('Payments recorded against this invoice are more than the new total. Void or reduce them first.');
      const bank = input.bankAccountId === d.bankAccountId ? {} : bankFor(d.firmId, input.bankAccountId);
      keepRevision(d, changeReason);
      Object.assign(d, body, bank, { revision: d.revision + 1, updatedBy: 'Demo visitor', updatedAt: now() });
      return { revision: d.revision };
    },
    async cancelDocument(id, reason, expectedRevision) {
      await delay();
      const d = forChange(id, expectedRevision);
      if (settledDoc(id) > 0) throw new Error('Payments are recorded against this invoice. Void those payments first, then cancel it.');
      keepRevision(d, `Cancelled: ${reason}`);
      Object.assign(d, {
        status: 'CANCELLED', cancelledAt: now(), cancelledBy: 'Demo visitor', cancelReason: reason,
        revision: d.revision + 1, updatedBy: 'Demo visitor', updatedAt: now(),
      });
      return { revision: d.revision };
    },
    revisions: async (id) => structuredClone(revisions.get(id) ?? []),

    async outstanding(firmId, fy) {
      await delay();
      const rows = new Map<number, OutstandingRow>();
      const row = (partyId: number) => {
        if (!rows.has(partyId)) {
          rows.set(partyId, {
            party_id: partyId, party_name: partyName(partyId), opening_balance: 0, total_invoiced: 0, total_received: 0,
            total_tds: 0, total_purchased: 0, total_paid: 0, closing_balance: 0,
          });
        }
        return rows.get(partyId)!;
      };
      for (const o of openingBalances.filter((o) => o.firmId === firmId && o.fy === fy)) row(o.partyId).opening_balance += o.paise / 100;
      for (const d of docs.filter((d) => d.firmId === firmId && d.docType === 'INV' && d.status === 'ISSUED' && fiscalYearOf(d.docDate) === fy)) {
        row(d.partyId).total_invoiced += d.grandTotal;
      }
      for (const p of live().filter((p) => p.firmId === firmId && fiscalYearOf(p.date) === fy)) {
        const r = row(p.partyId);
        if (p.direction === 'RECEIVED') {
          r.total_received += p.amountPaise / 100;
          r.total_tds += p.tdsPaise / 100;
        } else r.total_paid += (p.amountPaise + p.tdsPaise) / 100;
      }
      for (const b of bills.filter((b) => b.firmId === firmId && !b.isVoid && fiscalYearOf(b.date) === fy)) row(b.partyId).total_purchased += billTotal(b) / 100;
      for (const r of rows.values()) {
        r.closing_balance = Math.round((r.opening_balance + r.total_invoiced - r.total_received - r.total_tds - r.total_purchased + r.total_paid) * 100) / 100;
      }
      return [...rows.values()].sort((a, b) => Math.abs(b.closing_balance) - Math.abs(a.closing_balance) || a.party_name.localeCompare(b.party_name));
    },

    async statement(firmId, partyId, fy) {
      await delay();
      const entries: LedgerEntry[] = [];
      for (const d of docs.filter((d) => d.firmId === firmId && d.partyId === partyId && d.docType === 'INV' && d.status === 'ISSUED' && fiscalYearOf(d.docDate) === fy)) {
        entries.push({ date: d.docDate, kind: 'INVOICE', ref: d.docNo, details: 'Sales invoice', debitPaise: paiseOfDoc(d), creditPaise: 0, order: d.documentId });
      }
      for (const b of bills.filter((b) => b.firmId === firmId && b.partyId === partyId && !b.isVoid && fiscalYearOf(b.date) === fy)) {
        entries.push({ date: b.date, kind: 'PURCHASE', ref: b.billNo, details: 'Purchase bill', debitPaise: 0, creditPaise: billTotal(b), order: b.id });
      }
      for (const p of live().filter((p) => p.firmId === firmId && p.partyId === partyId && fiscalYearOf(p.date) === fy)) {
        const how = [p.mode, p.reference].filter(Boolean).join(' ');
        if (p.direction === 'RECEIVED') {
          entries.push({ date: p.date, kind: 'RECEIPT', ref: p.reference ?? '', details: `Received (${how})`, debitPaise: 0, creditPaise: p.amountPaise, order: p.id });
          if (p.tdsPaise) entries.push({ date: p.date, kind: 'TDS', ref: p.reference ?? '', details: 'TDS deducted by customer', debitPaise: 0, creditPaise: p.tdsPaise, order: p.id });
        } else {
          entries.push({ date: p.date, kind: 'PAYMENT', ref: p.reference ?? '', details: `Paid (${how})`, debitPaise: p.amountPaise, creditPaise: 0, order: p.id });
        }
      }
      const opening = openingBalances.filter((o) => o.firmId === firmId && o.partyId === partyId && o.fy === fy).reduce((s, o) => s + o.paise, 0);
      const rows = buildStatement(opening, entries);
      return { partyName: partyName(partyId), fiscalYear: fy, rows, closingPaise: rows.at(-1)?.balancePaise ?? 0 };
    },

    async openItems(firmId, partyId, direction) {
      await delay();
      return dueItems(firmId, partyId, direction).map((x) => ({
        id: x.id, ref: x.ref, date: x.date, total_amount: x.total / 100, settled: x.settled / 100, due: (x.total - x.settled) / 100,
      }));
    },

    async payments(f) {
      await delay();
      return payments
        .filter((p) => p.firmId === f.firmId && (!f.partyId || p.partyId === f.partyId) && (!f.fiscalYear || fiscalYearOf(p.date) === f.fiscalYear))
        .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)
        .map<PaymentRow>((p) => {
          const allocated = p.allocations.reduce((s, a) => s + a.paise, 0);
          const refOf = (id: number) => (p.direction === 'RECEIVED' ? docs.find((d) => d.documentId === id)?.docNo : bills.find((b) => b.id === id)?.billNo);
          return {
            payment_id: p.id, direction: p.direction, payment_date: p.date, amount: p.amountPaise / 100, tds_amount: p.tdsPaise / 100,
            mode: p.mode, reference: p.reference, notes: p.notes, is_void: p.isVoid, void_reason: p.voidReason,
            party_id: p.partyId, party_name: partyName(p.partyId), allocated: allocated / 100,
            advance: (p.amountPaise + p.tdsPaise - allocated) / 100,
            settles: p.allocations.map((a) => refOf(a.id)).filter(Boolean).join(', ') || null,
          };
        });
    },

    async recordPayment(input) {
      await delay();
      return addPayment(input);
    },

    async allocatePayment(paymentId, more) {
      await delay();
      const p = payments.find((x) => x.id === paymentId);
      if (!p) throw new Error('Payment not found');
      if (p.isVoid) throw new Error('This payment was voided');
      const left = p.amountPaise + p.tdsPaise - p.allocations.reduce((s, a) => s + a.paise, 0);
      const allocations = checkAllocations(left, p.firmId, p.partyId, p.direction, more);
      p.allocations.push(...allocations);
      return { advancePaise: left - allocations.reduce((s, a) => s + a.paise, 0) };
    },

    async voidPayment(paymentId, reason) {
      await delay();
      const p = payments.find((x) => x.id === paymentId && !x.isVoid);
      if (!p) throw new Error('Payment not found, or already voided');
      p.isVoid = true;
      p.voidReason = reason;
    },

    async purchaseBills(f) {
      await delay();
      return bills
        .filter((b) => !b.isVoid && b.firmId === f.firmId && (!f.partyId || b.partyId === f.partyId) && (!f.fiscalYear || fiscalYearOf(b.date) === f.fiscalYear))
        .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)
        .map<PurchaseBillRow>((b) => {
          const paid = paidBill(b.id);
          return {
            purchase_bill_id: b.id, supplier_bill_no: b.billNo, bill_date: b.date, party_id: b.partyId, party_name: partyName(b.partyId),
            basic_amount: b.taxablePaise / 100, gst_amount: b.gstPaise / 100, total_amount: billTotal(b) / 100,
            amount_paid: paid / 100, due_amount: (billTotal(b) - paid) / 100, payment_status: paymentStatus(billTotal(b), paid), notes: b.notes,
          };
        });
    },

    async createPurchaseBill(input) {
      await delay();
      const result = addBill(input);
      const party = parties.find((p) => p.party_id === input.partyId);
      if (party) party.is_supplier = true;
      return result;
    },

    async voidPurchaseBill(id, _reason) {
      await delay();
      const b = bills.find((x) => x.id === id && !x.isVoid);
      if (!b) throw new Error('Bill not found, or already voided');
      if (paidBill(id) > 0) throw new Error('Payments are recorded against this bill; void those payments first');
      b.isVoid = true;
    },
    async downloadFile(ref, format) {
      const doc = find(ref.documentId);
      const { buildFile } = await import('./files');
      return buildFile(sheetInput(doc), format);
    },
  };
}
