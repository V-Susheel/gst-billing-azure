import { getPool, sql } from './db';
import { HttpError } from './http';
import { allocationProblems, buildStatement, toPaise, type Allocation, type LedgerEntry } from './ledger-rules';
import { fiscalYearOf, type PaymentInput, type PurchaseBillInput } from './validation';

/**
 * The ledger (Day 7): payments received and made, what they settle, purchase bills,
 * party balances and statements. Status (Paid / Partly paid / Pending) is always worked
 * out from the payments, never typed. Wrong entries are voided, never deleted.
 */

type Tx = InstanceType<typeof sql.Transaction>;
const paiseOf = (v: unknown) => Math.round(Number(v) * 100);
const day = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d ?? '').slice(0, 10));

async function inTransaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);
  try {
    const result = await work(tx);
    await tx.commit();
    return result;
  } catch (err) {
    await tx.rollback().catch(() => undefined);
    throw err;
  }
}

/**
 * What's still due on the party's open invoices (payment received) or purchase bills
 * (payment made), locked so two payments can't over-settle the same invoice.
 */
async function lockedDue(tx: Tx, direction: 'RECEIVED' | 'PAID', firmId: number, partyId: number, ids: number[]) {
  const due = new Map<number, number>();
  if (!ids.length) return due;
  const req = new sql.Request(tx).input('firm_id', sql.Int, firmId).input('party_id', sql.Int, partyId);
  ids.forEach((id, i) => req.input(`id${i}`, sql.BigInt, id));
  const list = ids.map((_, i) => `@id${i}`).join(', ');
  const settled = `SELECT SUM(a.amount) FROM billing.payment_allocations a
                     JOIN billing.payments pm ON pm.payment_id = a.payment_id AND pm.is_void = 0`;
  const query =
    direction === 'RECEIVED'
      ? `SELECT d.document_id AS id, d.grand_total - COALESCE((${settled} WHERE a.document_id = d.document_id), 0) AS due
           FROM billing.documents d WITH (UPDLOCK, HOLDLOCK)
          WHERE d.document_id IN (${list}) AND d.firm_id = @firm_id AND d.party_id = @party_id
            AND d.doc_type = 'INV' AND d.status = 'ISSUED'`
      : `SELECT b.purchase_bill_id AS id, b.total_amount - COALESCE((${settled} WHERE a.purchase_bill_id = b.purchase_bill_id), 0) AS due
           FROM billing.purchase_bills b WITH (UPDLOCK, HOLDLOCK)
          WHERE b.purchase_bill_id IN (${list}) AND b.firm_id = @firm_id AND b.party_id = @party_id AND b.is_void = 0`;
  const rows = await req.query<{ id: number; due: number }>(query);
  for (const r of rows.recordset) if (paiseOf(r.due) > 0) due.set(Number(r.id), paiseOf(r.due));
  return due;
}

async function insertAllocations(tx: Tx, paymentId: number, direction: 'RECEIVED' | 'PAID', allocations: Allocation[], by: string) {
  for (const a of allocations) {
    await new sql.Request(tx)
      .input('payment_id', sql.BigInt, paymentId)
      .input('document_id', sql.BigInt, direction === 'RECEIVED' ? a.id : null)
      .input('purchase_bill_id', sql.BigInt, direction === 'PAID' ? a.id : null)
      .input('amount', sql.Decimal(14, 2), a.paise / 100)
      .input('by', sql.NVarChar(200), by)
      .query(`INSERT billing.payment_allocations (payment_id, document_id, purchase_bill_id, amount, created_by)
              VALUES (@payment_id, @document_id, @purchase_bill_id, @amount, @by)`);
  }
}

const label = (direction: 'RECEIVED' | 'PAID') => (direction === 'RECEIVED' ? 'invoice' : 'purchase bill');

/** Records a payment and what it settles. Anything not allocated stays as an advance. */
export async function recordPayment(input: PaymentInput, by: string) {
  const allocations: Allocation[] = input.allocations.map((a) => ({ id: a.id, paise: toPaise(a.amount) }));
  const available = toPaise(input.amount) + toPaise(input.tdsAmount);
  return inTransaction(async (tx) => {
    const due = await lockedDue(tx, input.direction, input.firmId, input.partyId, allocations.map((a) => a.id));
    const problems = allocationProblems(available, allocations, due, label(input.direction));
    if (problems.length) throw new HttpError(400, problems.join('. '));

    const inserted = await new sql.Request(tx)
      .input('firm_id', sql.Int, input.firmId)
      .input('party_id', sql.Int, input.partyId)
      .input('direction', sql.VarChar(8), input.direction)
      .input('fiscal_year', sql.Char(7), fiscalYearOf(input.paymentDate))
      .input('payment_date', sql.Date, input.paymentDate)
      .input('amount', sql.Decimal(14, 2), toPaise(input.amount) / 100)
      .input('tds_amount', sql.Decimal(14, 2), toPaise(input.tdsAmount) / 100)
      .input('mode', sql.VarChar(10), input.mode)
      .input('reference', sql.VarChar(100), input.reference)
      .input('notes', sql.NVarChar(500), input.notes)
      .input('by', sql.NVarChar(200), by)
      .query<{ payment_id: number }>(`
        INSERT billing.payments (firm_id, party_id, direction, fiscal_year, payment_date, amount, tds_amount, mode, reference, notes, created_by)
        OUTPUT INSERTED.payment_id
        SELECT @firm_id, @party_id, @direction, @fiscal_year, @payment_date, @amount, @tds_amount, @mode, @reference, @notes, @by
         WHERE EXISTS (SELECT 1 FROM billing.parties WHERE party_id = @party_id)
           AND EXISTS (SELECT 1 FROM billing.firms WHERE firm_id = @firm_id)`);
    const paymentId = inserted.recordset[0]?.payment_id;
    if (!paymentId) throw new HttpError(400, 'Firm or party not found');
    await insertAllocations(tx, paymentId, input.direction, allocations, by);
    const allocated = allocations.reduce((s, a) => s + a.paise, 0);
    return { paymentId, allocatedPaise: allocated, advancePaise: available - allocated };
  });
}

/** Allocates (more of) an earlier payment, e.g. an advance once the invoice is issued. */
export async function allocatePayment(paymentId: number, more: { id: number; amount: string }[], by: string) {
  return inTransaction(async (tx) => {
    const p = await new sql.Request(tx).input('id', sql.BigInt, paymentId).query<{
      firm_id: number; party_id: number; direction: 'RECEIVED' | 'PAID'; amount: number; tds_amount: number; is_void: boolean; allocated: number;
    }>(`
      SELECT p.firm_id, p.party_id, p.direction, p.amount, p.tds_amount, p.is_void,
             (SELECT COALESCE(SUM(a.amount), 0) FROM billing.payment_allocations a WHERE a.payment_id = p.payment_id) AS allocated
        FROM billing.payments p WITH (UPDLOCK, HOLDLOCK)
       WHERE p.payment_id = @id`);
    const pay = p.recordset[0];
    if (!pay) throw new HttpError(404, 'Payment not found');
    if (pay.is_void) throw new HttpError(409, 'This payment was voided');
    const allocations = more.map((a) => ({ id: a.id, paise: toPaise(a.amount) }));
    const left = paiseOf(pay.amount) + paiseOf(pay.tds_amount) - paiseOf(pay.allocated);
    const due = await lockedDue(tx, pay.direction, pay.firm_id, pay.party_id, allocations.map((a) => a.id));
    const problems = allocationProblems(left, allocations, due, label(pay.direction));
    if (problems.length) throw new HttpError(400, problems.join('. '));
    await insertAllocations(tx, paymentId, pay.direction, allocations, by);
    return { paymentId, advancePaise: left - allocations.reduce((s, a) => s + a.paise, 0) };
  });
}

/** Voids a payment entered by mistake: it stays on record, but no longer counts. */
export async function voidPayment(paymentId: number, reason: string, by: string) {
  const pool = await getPool();
  const r = await pool
    .request()
    .input('id', sql.BigInt, paymentId)
    .input('reason', sql.NVarChar(300), reason)
    .input('by', sql.NVarChar(200), by)
    .query(`UPDATE billing.payments SET is_void = 1, void_reason = @reason, voided_by = @by, voided_at = SYSUTCDATETIME()
             WHERE payment_id = @id AND is_void = 0`);
  if (!r.rowsAffected[0]) throw new HttpError(404, 'Payment not found, or already voided');
}

export async function createPurchaseBill(input: PurchaseBillInput, by: string) {
  const taxable = toPaise(input.taxableAmount);
  const gst = toPaise(input.gstAmount);
  return inTransaction(async (tx) => {
    try {
      const r = await new sql.Request(tx)
        .input('firm_id', sql.Int, input.firmId)
        .input('party_id', sql.Int, input.partyId)
        .input('fiscal_year', sql.Char(7), fiscalYearOf(input.billDate))
        .input('bill_no', sql.VarChar(50), input.supplierBillNo)
        .input('bill_date', sql.Date, input.billDate)
        .input('taxable', sql.Decimal(14, 2), taxable / 100)
        .input('gst', sql.Decimal(14, 2), gst / 100)
        .input('total', sql.Decimal(14, 2), (taxable + gst) / 100)
        .input('notes', sql.NVarChar(500), input.notes)
        .input('by', sql.NVarChar(200), by)
        .query<{ purchase_bill_id: number }>(`
          INSERT billing.purchase_bills (firm_id, party_id, fiscal_year, supplier_bill_no, bill_date, taxable_amount, gst_amount, total_amount, notes, created_by)
          OUTPUT INSERTED.purchase_bill_id
          VALUES (@firm_id, @party_id, @fiscal_year, @bill_no, @bill_date, @taxable, @gst, @total, @notes, @by);
          UPDATE billing.parties SET is_supplier = 1 WHERE party_id = @party_id AND is_supplier = 0;`);
      return { purchaseBillId: r.recordset[0]!.purchase_bill_id, totalPaise: taxable + gst };
    } catch (err) {
      const n = (err as { number?: number }).number;
      if (n === 2601 || n === 2627) throw new HttpError(409, 'This supplier bill number is already entered for this supplier');
      throw err;
    }
  });
}

/** Voids a purchase bill entered by mistake. Payments allocated to it must be voided first. */
export async function voidPurchaseBill(billId: number, reason: string) {
  return inTransaction(async (tx) => {
    const used = await new sql.Request(tx).input('id', sql.BigInt, billId).query<{ n: number }>(`
      SELECT COUNT(*) AS n FROM billing.payment_allocations a
        JOIN billing.payments p ON p.payment_id = a.payment_id AND p.is_void = 0
       WHERE a.purchase_bill_id = @id`);
    if (used.recordset[0]!.n > 0) throw new HttpError(409, 'Payments are recorded against this bill; void those payments first');
    const r = await new sql.Request(tx)
      .input('id', sql.BigInt, billId)
      .input('reason', sql.NVarChar(300), reason)
      .query(`UPDATE billing.purchase_bills SET is_void = 1, void_reason = @reason, voided_at = SYSUTCDATETIME()
               WHERE purchase_bill_id = @id AND is_void = 0`);
    if (!r.rowsAffected[0]) throw new HttpError(404, 'Bill not found, or already voided');
  });
}

/** Party balances for a firm and year (the "View" sheet of the Excel ledger). */
export async function outstanding(firmId: number, fiscalYear: string) {
  const pool = await getPool();
  const r = await pool.request().input('firm_id', sql.Int, firmId).input('fy', sql.Char(7), fiscalYear).query(`
    SELECT party_id, party_name, opening_balance, total_invoiced, total_received, total_tds,
           total_purchased, total_paid, closing_balance
      FROM billing.v_party_balance
     WHERE firm_id = @firm_id AND fiscal_year = @fy
     ORDER BY ABS(closing_balance) DESC, party_name`);
  return r.recordset;
}

/** Open invoices (payment received) or purchase bills (payment made) of a party, oldest first. */
export async function openItems(firmId: number, partyId: number, direction: 'RECEIVED' | 'PAID') {
  const pool = await getPool();
  const req = pool.request().input('firm_id', sql.Int, firmId).input('party_id', sql.Int, partyId);
  const r =
    direction === 'RECEIVED'
      ? await req.query(`
          SELECT document_id AS id, doc_no AS ref, doc_date AS date, total_amount, amount_settled AS settled, due_amount AS due
            FROM billing.v_sales_register
           WHERE firm_id = @firm_id AND party_id = @party_id AND due_amount > 0
           ORDER BY doc_date, doc_number`)
      : await req.query(`
          SELECT purchase_bill_id AS id, supplier_bill_no AS ref, bill_date AS date, total_amount, amount_paid AS settled, due_amount AS due
            FROM billing.v_purchase_register
           WHERE firm_id = @firm_id AND party_id = @party_id AND due_amount > 0
           ORDER BY bill_date, purchase_bill_id`);
  return r.recordset.map((x) => ({ ...x, date: day(x.date) }));
}

/** Payments for a firm, optionally one party or year, with what each settled and any advance left. */
export async function listPayments(filter: { firmId: number; fiscalYear?: string; partyId?: number }) {
  const pool = await getPool();
  const r = await pool
    .request()
    .input('firm_id', sql.Int, filter.firmId)
    .input('fy', sql.Char(7), filter.fiscalYear ?? null)
    .input('party_id', sql.Int, filter.partyId ?? null).query(`
      SELECT TOP (500) p.payment_id, p.direction, p.payment_date, p.amount, p.tds_amount, p.mode, p.reference, p.notes,
             p.is_void, p.void_reason, p.party_id, pa.name AS party_name,
             COALESCE(a.allocated, 0) AS allocated,
             p.amount + p.tds_amount - COALESCE(a.allocated, 0) AS advance,
             a.settles
        FROM billing.payments p
        JOIN billing.parties pa ON pa.party_id = p.party_id
        OUTER APPLY (
          SELECT SUM(x.amount) AS allocated,
                 STRING_AGG(COALESCE(d.doc_no, b.supplier_bill_no), ', ') AS settles
            FROM billing.payment_allocations x
            LEFT JOIN billing.documents d ON d.document_id = x.document_id
            LEFT JOIN billing.purchase_bills b ON b.purchase_bill_id = x.purchase_bill_id
           WHERE x.payment_id = p.payment_id
        ) a
       WHERE p.firm_id = @firm_id
         AND (@fy IS NULL OR p.fiscal_year = @fy)
         AND (@party_id IS NULL OR p.party_id = @party_id)
       ORDER BY p.payment_date DESC, p.payment_id DESC`);
  return r.recordset.map((x) => ({ ...x, payment_date: day(x.payment_date) }));
}

export async function listPurchaseBills(filter: { firmId: number; fiscalYear?: string; partyId?: number }) {
  const pool = await getPool();
  const r = await pool
    .request()
    .input('firm_id', sql.Int, filter.firmId)
    .input('fy', sql.Char(7), filter.fiscalYear ?? null)
    .input('party_id', sql.Int, filter.partyId ?? null).query(`
      SELECT TOP (500) purchase_bill_id, supplier_bill_no, bill_date, party_id, party_name, basic_amount, gst_amount,
             total_amount, amount_paid, due_amount, payment_status, notes
        FROM billing.v_purchase_register
       WHERE firm_id = @firm_id
         AND (@fy IS NULL OR fiscal_year = @fy)
         AND (@party_id IS NULL OR party_id = @party_id)
       ORDER BY bill_date DESC, purchase_bill_id DESC`);
  return r.recordset.map((x) => ({ ...x, bill_date: day(x.bill_date) }));
}

/** A party's statement for one financial year, with a running balance. */
export async function statement(firmId: number, partyId: number, fiscalYear: string) {
  const pool = await getPool();
  const r = await pool
    .request()
    .input('firm_id', sql.Int, firmId)
    .input('party_id', sql.Int, partyId)
    .input('fy', sql.Char(7), fiscalYear).query(`
      SELECT COALESCE(SUM(amount), 0) AS opening FROM billing.opening_balances
       WHERE firm_id = @firm_id AND party_id = @party_id AND fiscal_year = @fy;

      SELECT doc_date AS date, doc_no AS ref, grand_total AS amount, document_id AS id
        FROM billing.documents
       WHERE firm_id = @firm_id AND party_id = @party_id AND fiscal_year = @fy AND doc_type = 'INV' AND status = 'ISSUED';

      SELECT payment_date AS date, direction, amount, tds_amount, mode, reference, payment_id AS id
        FROM billing.payments
       WHERE firm_id = @firm_id AND party_id = @party_id AND fiscal_year = @fy AND is_void = 0;

      SELECT bill_date AS date, supplier_bill_no AS ref, total_amount AS amount, purchase_bill_id AS id
        FROM billing.purchase_bills
       WHERE firm_id = @firm_id AND party_id = @party_id AND fiscal_year = @fy AND is_void = 0;

      SELECT name FROM billing.parties WHERE party_id = @party_id;`);
  const [opening, invoices, payments, bills, party] = r.recordsets as unknown as Record<string, any>[][];
  const entries: LedgerEntry[] = [];
  for (const i of invoices!) {
    entries.push({ date: day(i.date), kind: 'INVOICE', ref: i.ref, details: 'Sales invoice', debitPaise: paiseOf(i.amount), creditPaise: 0, order: Number(i.id) });
  }
  for (const b of bills!) {
    entries.push({ date: day(b.date), kind: 'PURCHASE', ref: b.ref, details: 'Purchase bill', debitPaise: 0, creditPaise: paiseOf(b.amount), order: Number(b.id) });
  }
  for (const p of payments!) {
    const how = [p.mode, p.reference].filter(Boolean).join(' ');
    if (p.direction === 'RECEIVED') {
      entries.push({ date: day(p.date), kind: 'RECEIPT', ref: p.reference ?? '', details: `Received (${how})`, debitPaise: 0, creditPaise: paiseOf(p.amount), order: Number(p.id) });
      if (paiseOf(p.tds_amount) > 0) {
        entries.push({ date: day(p.date), kind: 'TDS', ref: p.reference ?? '', details: 'TDS deducted by customer', debitPaise: 0, creditPaise: paiseOf(p.tds_amount), order: Number(p.id) });
      }
    } else {
      entries.push({ date: day(p.date), kind: 'PAYMENT', ref: p.reference ?? '', details: `Paid (${how})`, debitPaise: paiseOf(p.amount), creditPaise: 0, order: Number(p.id) });
    }
  }
  const rows = buildStatement(paiseOf(opening![0]?.opening ?? 0), entries);
  return { partyName: party![0]?.name ?? '', fiscalYear, rows, closingPaise: rows.at(-1)?.balancePaise ?? 0 };
}

/** Amount already settled on an invoice; used to stop edits/cancels that would contradict payments. */
export async function settledOn(tx: Tx, documentId: number): Promise<number> {
  const r = await new sql.Request(tx).input('id', sql.BigInt, documentId).query<{ s: number }>(`
    SELECT COALESCE(SUM(a.amount), 0) AS s FROM billing.payment_allocations a
      JOIN billing.payments p ON p.payment_id = a.payment_id AND p.is_void = 0
     WHERE a.document_id = @id`);
  return paiseOf(r.recordset[0]?.s ?? 0);
}
