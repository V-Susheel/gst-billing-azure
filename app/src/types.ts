import type { DocType } from '@shared/invoice';
import type { TaxMode } from '@shared/money';
import type { DocumentInput, PartyInput } from '@shared/validation';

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
  search(filter: SearchFilter): Promise<DocSummary[]>;
  getDocument(id: number): Promise<DocDetail>;
  downloadFile(doc: DocRef, format: FileFormat): Promise<{ blob: Blob; fileName: string }>;
}
