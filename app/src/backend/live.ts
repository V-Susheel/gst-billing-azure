import { documentFileName, type DocType } from '@shared/invoice';
import type { TaxMode } from '@shared/money';
import type { Backend, DocDetail, DocRef, FileFormat, LedgerFilter, SearchFilter } from '../types';

/** Thrown for API errors; `fields` carries per-field messages from a 400. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly fields: { path: string; message: string }[] = [],
  ) {
    super(message);
  }
}

export interface LiveOptions {
  baseUrl: string;
  token: () => Promise<string>;
  /** Called with true while the database is resuming from pause, false when it answers. */
  onWaking?: (waking: boolean) => void;
  /** For tests: how long to wait between retries. */
  retryDelayMs?: number;
  maxWakeRetries?: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The real backend: the Function App API, with the user's Entra token on every call. */
export function liveBackend(opts: LiveOptions): Backend {
  const delay = opts.retryDelayMs ?? 5000;
  const maxRetries = opts.maxWakeRetries ?? 24; // ~2 minutes; resuming usually takes under one

  async function call(path: string, init: RequestInit = {}): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(`${opts.baseUrl}${path}`, {
        ...init,
        headers: { ...init.headers, Authorization: `Bearer ${await opts.token()}` },
      });
      if (res.status === 503 && attempt < maxRetries) {
        const body = await res.clone().json().catch(() => ({}));
        if (body.code === 'DB_WAKING') {
          opts.onWaking?.(true);
          await sleep(delay);
          continue;
        }
      }
      opts.onWaking?.(false);
      if (res.ok) return res;
      const body = await res.json().catch(() => ({}));
      throw new ApiError(res.status, body.error ?? `Request failed (${res.status})`, body.fields ?? []);
    }
  }
  const json = async <T>(path: string, init?: RequestInit): Promise<T> => (await call(path, init)).json() as Promise<T>;
  const post = <T>(path: string, body: unknown) =>
    json<T>(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  return {
    demo: false,
    me: () => json('/me'),
    firms: () => json('/firms'),
    parties: () => json('/parties'),
    createParty: (input) => post('/parties', input),
    items: () => json('/items'),
    createDocument: (input) => post('/documents', input),
    updateDocument: (id, input, expectedRevision, changeReason) =>
      json(`/documents/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...input, expectedRevision, changeReason }),
      }),
    cancelDocument: (id, reason, expectedRevision) => post(`/documents/${id}/cancel`, { reason, expectedRevision }),
    revisions: (id) => json(`/documents/${id}/revisions`),
    outstanding: (firmId, fiscalYear) => json(`/ledger/outstanding?${new URLSearchParams({ firmId: String(firmId), fiscalYear })}`),
    statement: (firmId, partyId, fiscalYear) =>
      json(`/ledger/statement?${new URLSearchParams({ firmId: String(firmId), partyId: String(partyId), fiscalYear })}`),
    openItems: (firmId, partyId, direction) =>
      json(`/ledger/open-items?${new URLSearchParams({ firmId: String(firmId), partyId: String(partyId), direction })}`),
    payments: (f) => json(`/payments?${filterParams(f)}`),
    recordPayment: (input) => post('/payments', input),
    allocatePayment: (id, allocations) => post(`/payments/${id}/allocate`, { allocations }),
    voidPayment: async (id, reason) => {
      await call(`/payments/${id}/void`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason }) });
    },
    purchaseBills: (f) => json(`/purchase-bills?${filterParams(f)}`),
    createPurchaseBill: (input) => post('/purchase-bills', input),
    voidPurchaseBill: async (id, reason) => {
      await call(`/purchase-bills/${id}/void`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason }) });
    },
    search: (f: SearchFilter) => {
      const q = new URLSearchParams({ firmId: String(f.firmId) });
      if (f.fiscalYear) q.set('fiscalYear', f.fiscalYear);
      if (f.docType) q.set('docType', f.docType);
      if (f.q?.trim()) q.set('q', f.q.trim());
      if (f.payment) q.set('payment', f.payment);
      return json(`/documents?${q}`);
    },
    getDocument: async (id) => toDetail(await json<Record<string, unknown>>(`/documents/${id}`)),
    async downloadFile(doc: DocRef, format: FileFormat) {
      const res = await call(`/documents/${doc.documentId}/file?format=${format}`);
      // Named here, the same way the API names it (INV-0104.pdf): a page on another origin
      // can't read the Content-Disposition header.
      return { blob: await res.blob(), fileName: documentFileName(doc.docType, doc.docNumber, format) };
    },
  };
}

const filterParams = (f: LedgerFilter) => {
  const q = new URLSearchParams({ firmId: String(f.firmId) });
  if (f.fiscalYear) q.set('fiscalYear', f.fiscalYear);
  if (f.partyId) q.set('partyId', String(f.partyId));
  return q;
};

const day = (v: unknown) => (typeof v === 'string' ? v.slice(0, 10) : '');
const text = (v: unknown) => (v === null || v === undefined ? '' : String(v));
/** 2.500 -> "2.5", 4 -> "4" */
const decimal = (v: unknown) => (Number.isFinite(Number(v)) ? String(Number(v)) : '');

/** Maps the API's database row (GET /documents/{id}) to the editor's shape. */
export function toDetail(row: Record<string, unknown>): DocDetail {
  const lines = (row.lines as Record<string, unknown>[] | undefined) ?? [];
  return {
    documentId: Number(row.document_id),
    docNo: text(row.doc_no),
    docNumber: Number(row.doc_number),
    docType: text(row.doc_type) as DocType,
    docDate: day(row.doc_date),
    firmId: Number(row.firm_id),
    partyId: Number(row.party_id),
    partyName: text(row.party_name),
    taxMode: (text(row.tax_mode) || (Number(row.igst_amount) > 0 ? 'IGST' : 'GST')) as TaxMode,
    showDiscount: Boolean(row.show_discount),
    billToText: text(row.bill_to_text),
    shipToText: text(row.ship_to_text),
    poNumber: text(row.po_number),
    poDate: day(row.po_date),
    dcNumber: text(row.dc_number),
    dcDate: day(row.dc_date),
    status: text(row.status),
    revision: Number(row.revision) || 1,
    updatedBy: text(row.updated_by),
    updatedAt: text(row.updated_at),
    cancelledAt: text(row.cancelled_at),
    cancelledBy: text(row.cancelled_by),
    cancelReason: text(row.cancel_reason),
    sourceDocumentId: row.source_document_id === null || row.source_document_id === undefined ? null : Number(row.source_document_id),
    sourceDocNo: text(row.source_doc_no),
    convertedTo: text(row.converted_to),
    amountSettled: row.amount_settled === null || row.amount_settled === undefined ? null : Number(row.amount_settled),
    letterhead: {
      legalName: text(row.firm_legal_name),
      address: text(row.firm_address),
      phone: row.firm_phone ? text(row.firm_phone) : null,
      gstin: text(row.firm_gstin),
    },
    bankAccountId: row.bank_account_id === null || row.bank_account_id === undefined ? null : Number(row.bank_account_id),
    bankName: text(row.bank_name),
    bankAccountNo: text(row.bank_account_no),
    bankIfsc: text(row.bank_ifsc).trim(),
    lines: lines.map((l) => ({
      description: text(l.description),
      hsnSac: text(l.hsn_sac),
      quantity: decimal(l.quantity),
      unit: text(l.unit) || 'NOS',
      rate: Number(l.rate).toFixed(2),
      discountPct: Number(l.discount_pct) ? decimal(l.discount_pct) : '',
      gstRate: Number(l.gst_rate),
      itemId: l.item_id === null || l.item_id === undefined ? null : Number(l.item_id),
    })),
  };
}
