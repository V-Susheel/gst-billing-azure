import { calculateDocument, type DocumentTotals, type TaxMode } from '@shared/money';
import { documentSchema, type DocumentInput } from '@shared/validation';
import type { DocType } from '@shared/invoice';
import type { DocDetail, Firm, Item, Party } from './types';

/**
 * The invoice being typed, kept as plain strings exactly as entered (like cells in the
 * Excel sheet). Totals are recalculated from it on every keystroke with the same code
 * the API uses, so what the page shows is what gets saved.
 */
export interface DraftLine {
  key: number;
  description: string;
  hsnSac: string;
  quantity: string;
  unit: string;
  rate: string;
  discountPct: string;
  gstRate: number;
  itemId: number | null;
}

export interface Draft {
  docType: DocType;
  docDate: string;
  partyId: number | null;
  billToText: string;
  shipToText: string;
  poNumber: string;
  poDate: string;
  dcNumber: string;
  dcDate: string;
  taxMode: TaxMode;
  showDiscount: boolean;
  /** The firm's bank account to print; null = the firm's default. */
  bankAccountId: number | null;
  /** Set when this document is made from a quotation or proforma. */
  sourceDocumentId?: number | null;
  lines: DraftLine[];
}

let nextKey = 1;
export const emptyLine = (gstRate = 18): DraftLine => ({
  key: nextKey++, description: '', hsnSac: '', quantity: '', unit: 'NOS', rate: '', discountPct: '', gstRate, itemId: null,
});

export const todayIso = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};

/** The account new invoices start with: the firm's default, else its first. */
export const defaultBankId = (firm?: Firm | null) =>
  firm ? (firm.bank_accounts.find((a) => a.is_default) ?? firm.bank_accounts[0])?.bank_account_id ?? null : null;

export function newDraft(docType: DocType = 'INV', firm?: Firm | null): Draft {
  return {
    docType, docDate: todayIso(), partyId: null, billToText: '', shipToText: '',
    poNumber: '', poDate: '', dcNumber: '', dcDate: '', taxMode: 'GST', showDiscount: false,
    bankAccountId: defaultBankId(firm),
    lines: [emptyLine(), emptyLine(), emptyLine()],
  };
}

/** A saved document opened again, or copied into a new one. */
export function draftFrom(doc: DocDetail): Draft {
  return {
    docType: doc.docType, docDate: doc.docDate, partyId: doc.partyId,
    billToText: doc.billToText, shipToText: doc.shipToText,
    poNumber: doc.poNumber, poDate: doc.poDate, dcNumber: doc.dcNumber, dcDate: doc.dcDate,
    taxMode: doc.taxMode, showDiscount: doc.showDiscount, bankAccountId: doc.bankAccountId,
    lines: doc.lines.map((l) => ({ ...l, key: nextKey++ })),
  };
}

/** What goes in "Billed to" when a customer is picked. */
export function billToFor(p: Party): string {
  return [p.name, p.billing_address, p.gstin ? `GSTIN: ${p.gstin}` : null].filter(Boolean).join('\n');
}

export function shipToFor(p: Party): string {
  return p.shipping_address ? `${p.name}\n${p.shipping_address}` : '';
}

/** Same state as the firm: CGST + SGST. Another state: IGST. */
export const taxModeFor = (firm: Firm, party: Party): TaxMode => (firm.state_code === party.state_code ? 'GST' : 'IGST');

/** A row nobody has typed in yet; ignored when calculating and saving. */
export const isBlank = (l: DraftLine) => !l.description.trim() && !l.quantity.trim() && !l.rate.trim() && !l.hsnSac.trim();

/** Fills HSN, rate and GST from a saved item when the description matches it exactly. */
export function applyItem(line: DraftLine, items: Item[]): DraftLine {
  const item = items.find((i) => i.name.toLowerCase() === line.description.trim().toLowerCase());
  if (!item) return line;
  return {
    ...line,
    itemId: item.item_id,
    hsnSac: line.hsnSac || item.hsn_sac,
    rate: line.rate || (item.default_rate === null ? '' : String(item.default_rate)),
    gstRate: item.gst_rate,
    unit: item.unit,
  };
}

export interface LiveTotals {
  totals: DocumentTotals | null;
  /** Per line (by key): the calculated values, or the reason the line can't be calculated yet. */
  lines: Map<number, { ok: true; index: number } | { ok: false; message: string }>;
}

/** Totals over every line that can be calculated; the others report why not. */
export function liveTotals(draft: Draft): LiveTotals {
  const lines: LiveTotals['lines'] = new Map();
  const good: DraftLine[] = [];
  for (const l of draft.lines) {
    if (isBlank(l)) continue;
    try {
      calculateDocument([toLineInput(l)], draft);
      lines.set(l.key, { ok: true, index: good.length });
      good.push(l);
    } catch (err) {
      lines.set(l.key, { ok: false, message: err instanceof Error ? err.message : 'Check this line' });
    }
  }
  const totals = good.length ? calculateDocument(good.map(toLineInput), draft) : null;
  return { totals, lines };
}

const toLineInput = (l: DraftLine) => ({
  description: l.description,
  hsnSac: l.hsnSac || null,
  quantity: l.quantity,
  rate: l.rate,
  discountPct: l.discountPct || null,
  gstRate: l.gstRate,
});

export type FieldErrors = Record<string, string>;

/**
 * Checks the draft with the API's own rules. Errors are keyed like the form fields:
 * "partyId", "docDate", "line:<key>:quantity", …
 */
export function toDocumentInput(draft: Draft, firmId: number): { input: DocumentInput } | { errors: FieldErrors } {
  const used = draft.lines.filter((l) => !isBlank(l));
  const errors: FieldErrors = {};
  if (!draft.partyId) errors.partyId = 'Choose a customer';
  if (!draft.billToText.trim()) errors.billToText = 'Billed to is empty';
  if (!used.length) errors.lines = 'Add at least one item';

  const parsed = documentSchema.safeParse({
    firmId,
    partyId: draft.partyId ?? 0,
    docType: draft.docType,
    docDate: draft.docDate,
    taxMode: draft.taxMode,
    showDiscount: draft.showDiscount,
    billToText: draft.billToText,
    shipToText: draft.shipToText,
    poNumber: draft.poNumber,
    poDate: draft.poDate || null,
    dcNumber: draft.dcNumber,
    dcDate: draft.dcDate || null,
    bankAccountId: draft.bankAccountId,
    sourceDocumentId: draft.sourceDocumentId ?? null,
    lines: used.map((l) => ({
      description: l.description,
      hsnSac: l.hsnSac,
      quantity: l.quantity,
      unit: l.unit || 'NOS',
      rate: l.rate,
      discountPct: draft.showDiscount ? l.discountPct || null : null,
      gstRate: l.gstRate,
      itemId: l.itemId,
    })),
  });
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const [first, index, field] = issue.path;
      const key = first === 'lines' && typeof index === 'number' && used[index] ? `line:${used[index].key}:${String(field ?? 'row')}` : String(first);
      if (key !== 'partyId') errors[key] ??= issue.message;
    }
  }
  // Amount checks (bad numbers, discount over 100%, …) come from the money code.
  for (const [key, state] of liveTotals(draft).lines) {
    if (!state.ok) errors[`line:${key}:row`] ??= state.message;
  }
  if (Object.keys(errors).length) return { errors };
  return { input: parsed.data! };
}
