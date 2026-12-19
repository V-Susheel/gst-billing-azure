import type { LineInput, TaxMode } from './money';

/**
 * What an invoice file is drawn from. The Excel builder (excel.ts) and the PDF
 * builder (pdf-layout.ts) both take this, so the two files always show the same data.
 *
 * Browser-safe: no Node APIs (the Day 5 demo page builds files in the browser).
 */

export type DocType = 'INV' | 'QUO' | 'PRO';

export interface FirmDetails {
  legalName: string;
  address: string; // may contain line breaks
  phone?: string | null;
  gstin: string;
  bankName?: string | null;
  bankAccountNo?: string | null;
  bankIfsc?: string | null;
}

export interface InvoiceSheetInput {
  docType: DocType;
  docNumber: number;
  docDate: string; // YYYY-MM-DD
  firm: FirmDetails;
  billToText: string;
  shipToText?: string | null; // blank = same as billed to
  poNumber?: string | null;
  poDate?: string | null;
  dcNumber?: string | null;
  dcDate?: string | null;
  taxMode: TaxMode;
  showDiscount: boolean;
  lines: LineInput[];
  /** Printed as "… (CANCELLED)" in the title. */
  cancelled?: boolean;
}

/** The title row: GST INVOICE, QUOTATION, … with (CANCELLED) when cancelled. */
export const titleOf = (input: Pick<InvoiceSheetInput, 'docType' | 'cancelled'>) =>
  `${TITLES[input.docType].title}${input.cancelled ? ' (CANCELLED)' : ''}`;

export const TITLES: Record<DocType, { title: string; label: string }> = {
  INV: { title: 'GST INVOICE', label: 'Invoice' },
  QUO: { title: 'QUOTATION', label: 'Quotation' },
  PRO: { title: 'PROFORMA INVOICE', label: 'Proforma' },
};

/** INV-0101.xlsx, INV-0101.pdf */
export function documentFileName(docType: DocType, docNumber: number, ext: 'xlsx' | 'pdf' = 'xlsx'): string {
  return `${docType}-${String(docNumber).padStart(4, '0')}.${ext}`;
}

/** 2026-12-16 -> 16.12.2026, as the original sheet prints dates. */
export function ddmmyyyy(iso?: string | null): string {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}

/** The address/shipping text to print: shipped-to falls back to billed-to. */
export function shipToOf(input: Pick<InvoiceSheetInput, 'billToText' | 'shipToText'>): string {
  return input.shipToText?.trim() ? input.shipToText : input.billToText;
}
