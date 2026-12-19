import { calculateDocument } from '@shared/money';
import { todayIso } from '../draft';
import { documentSchema, fiscalYearOf, partySchema } from '@shared/validation';
import type { InvoiceSheetInput } from '@shared/invoice';
import type { DocumentInput } from '@shared/validation';
import type { Backend, DocDetail, DocSummary, Firm, Item, Party, Revision, SavedDoc } from '../types';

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
        party_id: parties.length + 1, name: p.name, gstin: p.gstin, state_code: p.stateCode,
        billing_address: p.billingAddress, shipping_address: p.shippingAddress, phone: p.phone,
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
        .map<DocSummary>((d) => ({
          document_id: d.documentId, doc_no: d.docNo, doc_number: d.docNumber, doc_type: d.docType,
          doc_date: d.docDate, status: d.status, grand_total: d.grandTotal, party_name: d.partyName,
        }));
    },
    getDocument: async (id) => {
      const d = structuredClone(find(id));
      d.convertedTo = docs.filter((c) => c.sourceDocumentId === id && c.status !== 'CANCELLED').map((c) => c.docNo).join(', ');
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
      const bank = input.bankAccountId === d.bankAccountId ? {} : bankFor(d.firmId, input.bankAccountId);
      keepRevision(d, changeReason);
      Object.assign(d, body, bank, { revision: d.revision + 1, updatedBy: 'Demo visitor', updatedAt: now() });
      return { revision: d.revision };
    },
    async cancelDocument(id, reason, expectedRevision) {
      await delay();
      const d = forChange(id, expectedRevision);
      keepRevision(d, `Cancelled: ${reason}`);
      Object.assign(d, {
        status: 'CANCELLED', cancelledAt: now(), cancelledBy: 'Demo visitor', cancelReason: reason,
        revision: d.revision + 1, updatedBy: 'Demo visitor', updatedAt: now(),
      });
      return { revision: d.revision };
    },
    revisions: async (id) => structuredClone(revisions.get(id) ?? []),
    async downloadFile(ref, format) {
      const doc = find(ref.documentId);
      const { buildFile } = await import('./files');
      return buildFile(sheetInput(doc), format);
    },
  };
}
