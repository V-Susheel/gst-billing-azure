/**
 * Ledger rules shared by the API and the web page (browser-safe, integer paise only).
 *
 * Sign convention everywhere: a positive balance means the party owes the firm.
 *   invoice issued          +  (debit)
 *   payment received + TDS  −  (credit)
 *   purchase bill           −  (the firm owes the supplier)
 *   payment made            +
 */

export interface OpenItem {
  id: number;
  /** What's still due on it, in paise. */
  duePaise: number;
}

export interface Allocation {
  id: number;
  paise: number;
}

/**
 * Spreads a payment over the open items oldest first, the usual way a customer's payment
 * is applied when they don't say which invoices it's for. Whatever is left is an advance.
 */
export function autoAllocate(availablePaise: number, oldestFirst: OpenItem[]): Allocation[] {
  const out: Allocation[] = [];
  let left = availablePaise;
  for (const item of oldestFirst) {
    if (left <= 0) break;
    const take = Math.min(left, item.duePaise);
    if (take > 0) out.push({ id: item.id, paise: take });
    left -= take;
  }
  return out;
}

/**
 * Checks allocations against what the payment can cover and what each item still owes.
 * Returns problems in plain words; an empty list means it's fine.
 */
export function allocationProblems(
  availablePaise: number,
  allocations: Allocation[],
  dueById: Map<number, number>,
  itemLabel = 'invoice',
): string[] {
  const problems: string[] = [];
  const seen = new Set<number>();
  for (const a of allocations) {
    if (seen.has(a.id)) problems.push(`The same ${itemLabel} is listed twice`);
    seen.add(a.id);
    const due = dueById.get(a.id);
    if (due === undefined) problems.push(`That ${itemLabel} is not open for this party`);
    else if (a.paise > due) problems.push(`More than the ₹ ${rupees(due)} still due on an ${itemLabel}`);
    if (a.paise <= 0) problems.push('Allocated amounts must be more than zero');
  }
  const total = allocations.reduce((s, a) => s + a.paise, 0);
  if (total > availablePaise) problems.push(`Allocated ₹ ${rupees(total)} is more than the payment (₹ ${rupees(availablePaise)})`);
  return [...new Set(problems)];
}

export type EntryKind = 'OPENING' | 'INVOICE' | 'RECEIPT' | 'TDS' | 'PURCHASE' | 'PAYMENT';

export interface LedgerEntry {
  date: string; // YYYY-MM-DD
  kind: EntryKind;
  ref: string; // INV/2026-27/0101, UTR, supplier bill no.
  details: string;
  /** Increases what the party owes the firm. */
  debitPaise: number;
  /** Decreases it. */
  creditPaise: number;
  /** Ties entries on the same day: invoices before the payments against them. */
  order?: number;
}

export interface StatementRow extends LedgerEntry {
  balancePaise: number;
}

const KIND_ORDER: Record<EntryKind, number> = { OPENING: 0, INVOICE: 1, PURCHASE: 2, RECEIPT: 3, TDS: 4, PAYMENT: 5 };

/** Date-ordered statement with a running balance, like the party sheet in the Excel ledger. */
export function buildStatement(openingPaise: number, entries: LedgerEntry[]): StatementRow[] {
  const sorted = [...entries].sort(
    (a, b) => a.date.localeCompare(b.date) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || (a.order ?? 0) - (b.order ?? 0),
  );
  let balance = openingPaise;
  const rows: StatementRow[] = [];
  if (openingPaise !== 0 || sorted.length === 0) {
    rows.push({ date: '', kind: 'OPENING', ref: '', details: 'Opening balance', debitPaise: 0, creditPaise: 0, balancePaise: balance });
  }
  for (const e of sorted) {
    balance += e.debitPaise - e.creditPaise;
    rows.push({ ...e, balancePaise: balance });
  }
  return rows;
}

export type PaymentStatus = 'PAID' | 'PART_PAID' | 'PENDING';

export function paymentStatus(totalPaise: number, settledPaise: number): PaymentStatus {
  if (settledPaise >= totalPaise) return 'PAID';
  return settledPaise > 0 ? 'PART_PAID' : 'PENDING';
}

export const STATUS_LABEL: Record<PaymentStatus, string> = { PAID: 'Paid', PART_PAID: 'Partly paid', PENDING: 'Pending' };

/** "1,23,456.78"-free plain rupees for messages: 123456.78 */
function rupees(paise: number) {
  return (paise / 100).toFixed(2);
}

/** Rupees (number or "1,234.50") to paise without floating-point surprises. */
export function toPaise(v: number | string): number {
  const s = typeof v === 'number' ? v.toFixed(2) : v.replace(/,/g, '').trim();
  if (!/^\d+(\.\d{1,2})?$/.test(s)) throw new RangeError(`Not an amount: ${v}`);
  const [whole, frac = ''] = s.split('.');
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'));
}
