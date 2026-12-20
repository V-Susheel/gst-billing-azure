import type { DocType } from '@shared/invoice';
import type { TaxMode } from '@shared/money';
import type { DocumentInput, PartyInput, PaymentInput, PurchaseBillInput } from '@shared/validation';
import type { PaymentStatus, StatementRow } from '@shared/ledger-rules';

export type { PaymentStatus };
export type Direction = 'RECEIVED' | 'PAID';

/** One party's balance for a year. Positive = the party owes the firm. */
export interface OutstandingRow {
  party_id: number;
  party_name: string;
  opening_balance: number;
  total_invoiced: number;
  total_received: number;
  total_tds: number;
  total_purchased: number;
  total_paid: number;
  closing_balance: number;
}

export interface Statement {
  partyName: string;
  fiscalYear: string;
  rows: StatementRow[];
  closingPaise: number;
}

/** An unpaid invoice (or purchase bill) a payment can settle. */
export interface OpenItem {
  id: number;
  ref: string;
  date: string;
  total_amount: number;
  settled: number;
  due: number;
}

export interface PaymentRow {
  payment_id: number;
  direction: Direction;
  payment_date: string;
  amount: number;
  tds_amount: number;
  mode: string;
  reference: string | null;
  notes: string | null;
  is_void: boolean;
  void_reason: string | null;
  party_id: number;
  party_name: string;
  allocated: number;
  advance: number;
  settles: string | null;
}

export interface PurchaseBillRow {
  purchase_bill_id: number;
  supplier_bill_no: string;
  bill_date: string;
  party_id: number;
  party_name: string;
  basic_amount: number;
  gst_amount: number;
  total_amount: number;
  amount_paid: number;
  due_amount: number;
  payment_status: PaymentStatus;
  notes: string | null;
}

export interface LedgerFilter {
  firmId: number;
  fiscalYear?: string;
  partyId?: number;
}

/** Shapes returned by the API (column names as SQL returns them). */
export interface Firm {
  firm_id: number;
  code: string;
  legal_name: string;
  gstin: string;
  state_code: string;
  address: string;
  phone: string | null;
  /** Active accounts, the default first. */
  bank_accounts: BankAccount[];
}

export interface BankAccount {
  bank_account_id: number;
  label: string;
  bank_name: string;
  account_no: string;
  ifsc: string;
  is_default: boolean;
}

export interface Party {
  party_id: number;
  name: string;
  gstin: string | null;
  state_code: string;
  billing_address: string | null;
  shipping_address: string | null;
  phone: string | null;
  is_customer?: boolean;
  is_supplier?: boolean;
}

export interface Item {
  item_id: number;
  name: string;
  hsn_sac: string;
  unit: string;
  default_rate: number | null;
  gst_rate: number;
}

export interface DocSummary {
  document_id: number;
  doc_no: string;
  doc_number: number;
  doc_type: DocType;
  doc_date: string;
  status: string;
  grand_total: number;
  party_name: string;
  /** Invoices only: worked out from the payments recorded against them. */
  amount_settled?: number | null;
  due_amount?: number | null;
  payment_status?: PaymentStatus | null;
}

export interface SavedDoc {
  documentId: number;
  docNo: string;
  docNumber: number;
  fiscalYear: string;
  roundedTotal: number;
}

/** A saved document, in the form the editor works with. */
export interface DocDetail {
  documentId: number;
  docNo: string;
  docNumber: number;
  docType: DocType;
  docDate: string;
  firmId: number;
  partyId: number;
  partyName: string;
  taxMode: TaxMode;
  showDiscount: boolean;
  billToText: string;
  shipToText: string;
  poNumber: string;
  poDate: string;
  dcNumber: string;
  dcDate: string;
  status: string;
  /** Goes up by one with every change; sent back with a change so two edits can't overwrite each other. */
  revision: number;
  updatedBy: string;
  updatedAt: string;
  cancelledAt: string;
  cancelledBy: string;
  cancelReason: string;
  sourceDocumentId: number | null;
  /** The quotation/proforma this was made from, and what was made from it. */
  sourceDocNo: string;
  convertedTo: string;
  /** Invoices: received + TDS settled against it so far (null for quotations and proformas). */
  amountSettled: number | null;
  /** The firm's details as printed when the document was issued. */
  letterhead: { legalName: string; address: string; phone: string | null; gstin: string };
  /** The bank account printed on this document, as it was when issued. */
  bankAccountId: number | null;
  bankName: string;
  bankAccountNo: string;
  bankIfsc: string;
  lines: {
    description: string;
    hsnSac: string;
    quantity: string;
    unit: string;
    rate: string;
    discountPct: string;
    gstRate: number;
    itemId: number | null;
  }[];
}

export interface SearchFilter {
  firmId: number;
  fiscalYear?: string;
  docType?: DocType;
  q?: string;
  /** DUE = pending or partly paid. */
  payment?: PaymentStatus | 'DUE';
}

export type FileFormat = 'xlsx' | 'pdf';

export interface Revision {
  revision: number;
  changed_by: string;
  changed_at: string;
  reason: string | null;
  grand_total: number | null;
}

/** Enough to fetch and name a document's file. */
export interface DocRef {
  documentId: number;
  docType: DocType;
  docNumber: number;
}

/** What the pages need from a backend: the real API, or the in-browser demo. */
export interface Backend {
  readonly demo: boolean;
  me(): Promise<{ name: string; username: string }>;
  firms(): Promise<Firm[]>;
  parties(): Promise<Party[]>;
  createParty(input: PartyInput): Promise<Party>;
  items(): Promise<Item[]>;
  createDocument(input: DocumentInput): Promise<SavedDoc>;
  updateDocument(id: number, input: DocumentInput, expectedRevision: number, changeReason: string | null): Promise<{ revision: number }>;
  cancelDocument(id: number, reason: string, expectedRevision: number): Promise<{ revision: number }>;
  revisions(id: number): Promise<Revision[]>;
  // Ledger (Day 7)
  outstanding(firmId: number, fiscalYear: string): Promise<OutstandingRow[]>;
  statement(firmId: number, partyId: number, fiscalYear: string): Promise<Statement>;
  openItems(firmId: number, partyId: number, direction: Direction): Promise<OpenItem[]>;
  payments(filter: LedgerFilter): Promise<PaymentRow[]>;
  recordPayment(input: PaymentInput): Promise<{ paymentId: number; advancePaise: number }>;
  allocatePayment(paymentId: number, allocations: { id: number; amount: string }[]): Promise<{ advancePaise: number }>;
  voidPayment(paymentId: number, reason: string): Promise<void>;
  purchaseBills(filter: LedgerFilter): Promise<PurchaseBillRow[]>;
  createPurchaseBill(input: PurchaseBillInput): Promise<{ purchaseBillId: number }>;
  voidPurchaseBill(id: number, reason: string): Promise<void>;
  search(filter: SearchFilter): Promise<DocSummary[]>;
  getDocument(id: number): Promise<DocDetail>;
  downloadFile(doc: DocRef, format: FileFormat): Promise<{ blob: Blob; fileName: string }>;
}
