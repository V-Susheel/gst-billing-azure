import { calculateDocument } from './money';
import { amountInWords } from './words';
import { fiscalYearOf, type DocumentInput } from './validation';
import { getPool, sql } from './db';
import { HttpError } from './http';
import { settledOn } from './ledger';
import { buildInvoiceWorkbook, XLSX_MIME, type DocType, type InvoiceSheetInput } from './excel';
import { downloadFile, invoiceBlobPath, uploadFile } from './blob';
import { renderInvoicePdf } from './pdf';

const toRupees = (paise: number) => paise / 100;

export interface SavedDocument {
  documentId: number;
  docNo: string;
  docNumber: number;
  fiscalYear: string;
  grandTotal: number;
  roundedTotal: number;
  amountInWords: string;
  excel: ExcelResult;
}

export type ExcelResult =
  | { saved: true; path: string; onePage: boolean }
  | { saved: false; reason: string };

type Tx = InstanceType<typeof sql.Transaction>;
type Totals = ReturnType<typeof calculateDocument>;

/** Which document types can be made from which (quotation → proforma → invoice). */
const CONVERSIONS: Record<string, string[]> = { QUO: ['PRO', 'INV'], PRO: ['INV'], INV: [] };

/** The bank account to print: the one chosen, or the firm's default. Copied onto the document. */
async function resolveBank(tx: Tx, firmId: number, bankAccountId: number | null | undefined) {
  const bank = await new sql.Request(tx)
    .input('firm_id', sql.Int, firmId)
    .input('bank_account_id', sql.Int, bankAccountId ?? null)
    .query<{ bank_account_id: number; bank_name: string; account_no: string; ifsc: string }>(`
      SELECT TOP (1) bank_account_id, bank_name, account_no, ifsc
        FROM billing.firm_bank_accounts
       WHERE firm_id = @firm_id AND is_active = 1
         AND (bank_account_id = @bank_account_id OR (@bank_account_id IS NULL AND is_default = 1))`);
  const account = bank.recordset[0] ?? null;
  if (bankAccountId && !account) throw new HttpError(400, "Choose one of this firm's bank accounts");
  return account;
}

/** The fields shared by a new document and an edited one (all amounts recalculated here). */
function withHeaderInputs(req: InstanceType<typeof sql.Request>, input: DocumentInput, totals: Totals) {
  return req
    .input('party_id', sql.Int, input.partyId)
    .input('doc_date', sql.Date, input.docDate)
    .input('bill_to_text', sql.NVarChar(1000), input.billToText)
    .input('ship_to_text', sql.NVarChar(1000), input.shipToText)
    .input('po_number', sql.VarChar(50), input.poNumber)
    .input('po_date', sql.Date, input.poDate ?? null)
    .input('dc_number', sql.VarChar(50), input.dcNumber)
    .input('dc_date', sql.Date, input.dcDate ?? null)
    .input('notes', sql.NVarChar(1000), input.notes)
    .input('show_discount', sql.Bit, input.showDiscount)
    .input('tax_mode', sql.VarChar(4), input.taxMode)
    .input('gross_amount', sql.Decimal(14, 2), toRupees(totals.amountPaise))
    .input('discount_amount', sql.Decimal(14, 2), toRupees(totals.amountPaise - totals.taxablePaise))
    .input('taxable_amount', sql.Decimal(14, 2), toRupees(totals.taxablePaise))
    .input('cgst_amount', sql.Decimal(14, 2), toRupees(totals.cgstPaise))
    .input('sgst_amount', sql.Decimal(14, 2), toRupees(totals.sgstPaise))
    .input('igst_amount', sql.Decimal(14, 2), toRupees(totals.igstPaise))
    .input('round_off', sql.Decimal(6, 2), toRupees(totals.roundOffPaise))
    .input('grand_total', sql.Decimal(14, 2), toRupees(totals.roundedTotalPaise))
    .input('amount_in_words', sql.NVarChar(300), amountInWords(totals.roundedTotalPaise));
}

async function insertLines(tx: Tx, documentId: number, input: DocumentInput, totals: Totals) {
  for (const [i, line] of input.lines.entries()) {
    const calc = totals.lines[i]!;
    const half = input.taxMode === 'GST' ? Math.ceil(calc.gstPaise / 2) : 0;
    await new sql.Request(tx)
      .input('document_id', sql.BigInt, documentId)
      .input('line_no', sql.SmallInt, calc.lineNo)
      .input('item_id', sql.Int, line.itemId ?? null)
      .input('description', sql.NVarChar(2000), line.description)
      .input('hsn_sac', sql.VarChar(8), line.hsnSac)
      .input('quantity', sql.Decimal(12, 3), Number(line.quantity.replace(/,/g, '')))
      .input('unit', sql.VarChar(10), line.unit)
      .input('rate', sql.Decimal(14, 2), Number(line.rate.replace(/,/g, '')))
      .input('discount_pct', sql.Decimal(5, 2), calc.discountPct)
      .input('taxable_value', sql.Decimal(14, 2), toRupees(calc.grossPaise))
      .input('gst_rate', sql.Decimal(5, 2), calc.gstRate)
      .input('cgst_amount', sql.Decimal(14, 2), toRupees(half))
      .input('sgst_amount', sql.Decimal(14, 2), toRupees(input.taxMode === 'GST' ? calc.gstPaise - half : 0))
      .input('igst_amount', sql.Decimal(14, 2), toRupees(input.taxMode === 'IGST' ? calc.gstPaise : 0))
      .input('line_total', sql.Decimal(14, 2), toRupees(calc.totalPaise)).query(`
        INSERT billing.document_lines (
          document_id, line_no, item_id, description, hsn_sac, quantity, unit, rate, discount_pct,
          taxable_value, gst_rate, cgst_amount, sgst_amount, igst_amount, line_total)
        VALUES (
          @document_id, @line_no, @item_id, @description, @hsn_sac, @quantity, @unit, @rate, @discount_pct,
          @taxable_value, @gst_rate, @cgst_amount, @sgst_amount, @igst_amount, @line_total)`);
  }
}

/** Stores the document as it is now in document_revisions (header and lines as JSON), before a change. */
async function keepRevision(tx: Tx, documentId: number, changedBy: string, reason: string | null) {
  await new sql.Request(tx)
    .input('id', sql.BigInt, documentId)
    .input('changed_by', sql.NVarChar(200), changedBy)
    .input('reason', sql.NVarChar(300), reason)
    .query(`
      INSERT billing.document_revisions (document_id, revision, snapshot_json, changed_by, reason)
      SELECT d.document_id, d.revision,
             (SELECT d2.*,
                     (SELECT l.* FROM billing.document_lines l WHERE l.document_id = d2.document_id
                       ORDER BY l.line_no FOR JSON PATH) AS lines
                FROM billing.documents d2 WHERE d2.document_id = d.document_id
                 FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
             @changed_by, @reason
        FROM billing.documents d
       WHERE d.document_id = @id`);
}

/** Excel copy after a save or change: best-effort; rebuilt on first download if this fails. */
async function refreshExcel(documentId: number): Promise<ExcelResult> {
  try {
    const stored = await storeExcel(documentId);
    return { saved: true, path: stored.path, onePage: stored.onePage };
  } catch (err) {
    return { saved: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Saves and issues a document in one transaction: allocates the next number,
 * writes the header with frozen totals, then the lines. All amounts are
 * computed here from the inputs; totals sent by the browser are never trusted.
 * The firm's letterhead and the bank account are copied onto the document, so later
 * changes to the firm never alter what an issued document prints.
 */
export async function createDocument(input: DocumentInput, createdBy: string): Promise<SavedDocument> {
  const totals = calculateDocument(input.lines, { taxMode: input.taxMode, showDiscount: input.showDiscount });
  const fiscalYear = fiscalYearOf(input.docDate);

  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);
  try {
    if (input.sourceDocumentId) {
      // Converting: the source must be an issued quotation/proforma of the same firm.
      const src = await new sql.Request(tx)
        .input('id', sql.BigInt, input.sourceDocumentId)
        .query<{ firm_id: number; doc_type: string; status: string }>(
          'SELECT firm_id, doc_type, status FROM billing.documents WHERE document_id = @id');
      const s = src.recordset[0];
      if (!s || s.firm_id !== input.firmId) throw new HttpError(400, 'The document to convert was not found for this firm');
      if (s.status === 'CANCELLED') throw new HttpError(409, 'A cancelled document cannot be converted');
      if (!CONVERSIONS[s.doc_type]?.includes(input.docType)) {
        throw new HttpError(400, `A ${s.doc_type} cannot be converted to ${input.docType}`);
      }
    }

    const account = await resolveBank(tx, input.firmId, input.bankAccountId);

    const seq = await new sql.Request(tx)
      .input('firm_id', sql.Int, input.firmId)
      .input('doc_type', sql.Char(3), input.docType)
      .input('fiscal_year', sql.Char(7), fiscalYear)
      .output('next', sql.Int)
      .execute('billing.usp_next_doc_number');
    const docNumber = seq.output.next as number;

    const header = await withHeaderInputs(new sql.Request(tx), input, totals)
      .input('firm_id', sql.Int, input.firmId)
      .input('doc_type', sql.Char(3), input.docType)
      .input('fiscal_year', sql.Char(7), fiscalYear)
      .input('doc_number', sql.Int, docNumber)
      .input('source_document_id', sql.BigInt, input.sourceDocumentId ?? null)
      .input('created_by', sql.NVarChar(200), createdBy)
      .input('bank_account_id', sql.Int, account?.bank_account_id ?? null)
      .input('bank_name', sql.NVarChar(100), account?.bank_name ?? null)
      .input('bank_account_no', sql.VarChar(30), account?.account_no ?? null)
      .input('bank_ifsc', sql.Char(11), account?.ifsc ?? null)
      .query<{ document_id: number; doc_no: string }>(`
        INSERT billing.documents (
          firm_id, party_id, doc_type, fiscal_year, doc_number, doc_date, status, source_document_id,
          bill_to_text, ship_to_text, po_number, po_date, dc_number, dc_date, notes, show_discount, tax_mode,
          gross_amount, discount_amount, taxable_amount, cgst_amount, sgst_amount, igst_amount,
          round_off, grand_total, amount_in_words, created_by, issued_at,
          bank_account_id, bank_name, bank_account_no, bank_ifsc,
          firm_legal_name, firm_address, firm_phone, firm_gstin)
        OUTPUT INSERTED.document_id, INSERTED.doc_no
        SELECT
          @firm_id, @party_id, @doc_type, @fiscal_year, @doc_number, @doc_date, 'ISSUED', @source_document_id,
          @bill_to_text, @ship_to_text, @po_number, @po_date, @dc_number, @dc_date, @notes, @show_discount, @tax_mode,
          @gross_amount, @discount_amount, @taxable_amount, @cgst_amount, @sgst_amount, @igst_amount,
          @round_off, @grand_total, @amount_in_words, @created_by, SYSUTCDATETIME(),
          @bank_account_id, @bank_name, @bank_account_no, @bank_ifsc,
          f.legal_name, f.address, f.phone, f.gstin
          FROM billing.firms f WHERE f.firm_id = @firm_id`);

    const row = header.recordset[0];
    if (!row) throw new HttpError(400, 'Firm not found');
    await insertLines(tx, row.document_id, input, totals);
    await tx.commit();

    return {
      excel: await refreshExcel(row.document_id),
      documentId: row.document_id,
      docNo: row.doc_no,
      docNumber,
      fiscalYear,
      grandTotal: toRupees(totals.grandTotalPaise),
      roundedTotal: toRupees(totals.roundedTotalPaise),
      amountInWords: amountInWords(totals.roundedTotalPaise),
    };
  } catch (err) {
    await tx.rollback().catch(() => undefined);
    throw err;
  }
}

interface CurrentDoc {
  firm_id: number;
  party_id: number;
  doc_type: string;
  fiscal_year: string;
  status: string;
  revision: number;
  bank_account_id: number | null;
}

/** Locks the document for a change and checks nobody else changed it since it was opened. */
async function lockForChange(tx: Tx, documentId: number, expectedRevision: number): Promise<CurrentDoc> {
  const cur = await new sql.Request(tx)
    .input('id', sql.BigInt, documentId)
    .query<CurrentDoc>(`
      SELECT firm_id, party_id, doc_type, fiscal_year, status, revision, bank_account_id
        FROM billing.documents WITH (UPDLOCK, HOLDLOCK)
       WHERE document_id = @id`);
  const doc = cur.recordset[0];
  if (!doc) throw new HttpError(404, 'Invoice not found');
  if (doc.status === 'CANCELLED') throw new HttpError(409, 'This document is cancelled and can no longer be changed');
  if (doc.revision !== expectedRevision) {
    throw new HttpError(409, 'This document was changed since you opened it. Open it again to see the latest version.');
  }
  return doc;
}

/**
 * Edits an issued document. The version before the change is kept in document_revisions,
 * the number stays the same, and the totals are recalculated. The date must stay in the
 * same financial year, because the number belongs to that year's series.
 */
export async function updateDocument(
  documentId: number,
  input: DocumentInput,
  expectedRevision: number,
  changedBy: string,
  reason: string | null,
): Promise<{ revision: number; excel: ExcelResult }> {
  const totals = calculateDocument(input.lines, { taxMode: input.taxMode, showDiscount: input.showDiscount });
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);
  try {
    const cur = await lockForChange(tx, documentId, expectedRevision);
    if (cur.firm_id !== input.firmId || cur.doc_type !== input.docType) {
      throw new HttpError(400, 'The firm and document type of a saved document cannot be changed');
    }
    if (fiscalYearOf(input.docDate) !== cur.fiscal_year) {
      throw new HttpError(400, `The date must stay within FY ${cur.fiscal_year}, the year this number belongs to`);
    }
    // Payments already recorded against an invoice must still fit it after the change.
    const settled = await settledOn(tx, documentId);
    if (settled > 0 && input.partyId !== cur.party_id) {
      throw new HttpError(409, 'Payments are recorded against this invoice, so its customer cannot be changed. Void those payments first.');
    }
    if (settled > totals.roundedTotalPaise) {
      throw new HttpError(409, `Payments of ₹ ${(settled / 100).toFixed(2)} are recorded against this invoice, more than the new total. Void or reduce them first.`);
    }

    await keepRevision(tx, documentId, changedBy, reason);

    // Same account as before: keep what was printed. A different one: copy its current details.
    const sameBank = input.bankAccountId === cur.bank_account_id || (!input.bankAccountId && cur.bank_account_id !== null);
    const account = sameBank ? null : await resolveBank(tx, input.firmId, input.bankAccountId);

    const updated = await withHeaderInputs(new sql.Request(tx), input, totals)
      .input('id', sql.BigInt, documentId)
      .input('updated_by', sql.NVarChar(200), changedBy)
      .input('change_bank', sql.Bit, !sameBank)
      .input('bank_account_id', sql.Int, account?.bank_account_id ?? null)
      .input('bank_name', sql.NVarChar(100), account?.bank_name ?? null)
      .input('bank_account_no', sql.VarChar(30), account?.account_no ?? null)
      .input('bank_ifsc', sql.Char(11), account?.ifsc ?? null)
      .query<{ revision: number }>(`
        UPDATE billing.documents SET
          party_id = @party_id, doc_date = @doc_date, bill_to_text = @bill_to_text, ship_to_text = @ship_to_text,
          po_number = @po_number, po_date = @po_date, dc_number = @dc_number, dc_date = @dc_date, notes = @notes,
          show_discount = @show_discount, tax_mode = @tax_mode,
          gross_amount = @gross_amount, discount_amount = @discount_amount, taxable_amount = @taxable_amount,
          cgst_amount = @cgst_amount, sgst_amount = @sgst_amount, igst_amount = @igst_amount,
          round_off = @round_off, grand_total = @grand_total, amount_in_words = @amount_in_words,
          bank_account_id = CASE WHEN @change_bank = 1 THEN @bank_account_id ELSE bank_account_id END,
          bank_name       = CASE WHEN @change_bank = 1 THEN @bank_name       ELSE bank_name END,
          bank_account_no = CASE WHEN @change_bank = 1 THEN @bank_account_no ELSE bank_account_no END,
          bank_ifsc       = CASE WHEN @change_bank = 1 THEN @bank_ifsc       ELSE bank_ifsc END,
          revision = revision + 1, updated_by = @updated_by, updated_at = SYSUTCDATETIME()
        OUTPUT INSERTED.revision
        WHERE document_id = @id`);

    await new sql.Request(tx).input('id', sql.BigInt, documentId)
      .query('DELETE billing.document_lines WHERE document_id = @id');
    await insertLines(tx, documentId, input, totals);
    await tx.commit();

    // Blob versioning keeps the previous Excel file too.
    return { revision: updated.recordset[0]!.revision, excel: await refreshExcel(documentId) };
  } catch (err) {
    await tx.rollback().catch(() => undefined);
    throw err;
  }
}

/**
 * Cancels an issued document. Its number stays used (GST numbering must have no gaps),
 * the version before is kept in document_revisions, and the files show it as CANCELLED.
 */
export async function cancelDocument(documentId: number, reason: string, expectedRevision: number, cancelledBy: string) {
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);
  try {
    await lockForChange(tx, documentId, expectedRevision);
    if ((await settledOn(tx, documentId)) > 0) {
      throw new HttpError(409, 'Payments are recorded against this invoice. Void those payments first, then cancel it.');
    }
    await keepRevision(tx, documentId, cancelledBy, `Cancelled: ${reason}`);
    const res = await new sql.Request(tx)
      .input('id', sql.BigInt, documentId)
      .input('reason', sql.NVarChar(300), reason)
      .input('by', sql.NVarChar(200), cancelledBy)
      .query<{ revision: number }>(`
        UPDATE billing.documents
           SET status = 'CANCELLED', cancelled_at = SYSUTCDATETIME(), cancel_reason = @reason, cancelled_by = @by,
               revision = revision + 1, updated_by = @by, updated_at = SYSUTCDATETIME()
        OUTPUT INSERTED.revision
         WHERE document_id = @id`);
    await tx.commit();
    return { revision: res.recordset[0]!.revision, excel: await refreshExcel(documentId) };
  } catch (err) {
    await tx.rollback().catch(() => undefined);
    throw err;
  }
}

/** The change history of a document, newest first. */
export async function listRevisions(documentId: number) {
  const pool = await getPool();
  const result = await pool.request().input('id', sql.BigInt, documentId).query(`
    SELECT revision, changed_by, changed_at, reason,
           TRY_CAST(JSON_VALUE(snapshot_json, '$.grand_total') AS DECIMAL(14, 2)) AS grand_total
      FROM billing.document_revisions
     WHERE document_id = @id
     ORDER BY revision DESC`);
  return result.recordset;
}

export async function getDocument(documentId: number) {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('id', sql.BigInt, documentId)
    .query(`
      SELECT d.*, p.name AS party_name, p.gstin AS party_gstin,
             s.doc_no AS source_doc_no,   -- the quotation/proforma it was converted from
             (SELECT STRING_AGG(c.doc_no, ', ') FROM billing.documents c
               WHERE c.source_document_id = d.document_id AND c.status <> 'CANCELLED') AS converted_to,
             r.amount_settled   -- invoices only: received + TDS allocated to it
        FROM billing.documents d
        LEFT JOIN billing.v_sales_register r ON r.document_id = d.document_id
        JOIN billing.parties p ON p.party_id = d.party_id
        LEFT JOIN billing.documents s ON s.document_id = d.source_document_id
       WHERE d.document_id = @id;
      SELECT * FROM billing.document_lines WHERE document_id = @id ORDER BY line_no;`);
  const sets = result.recordsets as unknown as Record<string, unknown>[][];
  const header = sets[0]?.[0];
  if (!header) return null;
  return { ...header, lines: sets[1] ?? [] };
}

export async function searchDocuments(filter: {
  firmId: number;
  fiscalYear?: string;
  docType?: string;
  q?: string;
  from?: string;
  to?: string;
  payment?: 'PENDING' | 'PART_PAID' | 'PAID' | 'DUE';
}) {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('firm_id', sql.Int, filter.firmId)
    .input('fy', sql.Char(7), filter.fiscalYear ?? null)
    .input('type', sql.Char(3), filter.docType ?? null)
    .input('q', sql.NVarChar(102), filter.q ? `%${filter.q}%` : null)
    .input('from', sql.Date, filter.from ?? null)
    .input('to', sql.Date, filter.to ?? null)
    .input('payment', sql.VarChar(10), filter.payment ?? null)
    .query(`
      SELECT TOP (200) d.document_id, d.doc_no, d.doc_number, d.doc_type, d.doc_date, d.status,
             d.grand_total, p.name AS party_name,
             r.amount_settled, r.due_amount, r.payment_status   -- invoices only (NULL for quotations etc.)
        FROM billing.documents d
        JOIN billing.parties p ON p.party_id = d.party_id
        LEFT JOIN billing.v_sales_register r ON r.document_id = d.document_id
       WHERE d.firm_id = @firm_id
         AND (@payment IS NULL OR r.payment_status = @payment
              OR (@payment = 'DUE' AND r.payment_status IN ('PENDING', 'PART_PAID')))
         AND (@fy   IS NULL OR d.fiscal_year = @fy)
         AND (@type IS NULL OR d.doc_type = @type)
         AND (@from IS NULL OR d.doc_date >= @from)
         AND (@to   IS NULL OR d.doc_date <= @to)
         AND (@q IS NULL OR p.name LIKE @q OR d.doc_no LIKE @q
              OR CAST(d.doc_number AS VARCHAR(10)) LIKE @q OR CAST(d.grand_total AS VARCHAR(20)) LIKE @q)
       ORDER BY d.doc_date DESC, d.doc_number DESC`);
  return result.recordset;
}


// ---------------------------------------------------------------------------
// Excel copy (Day 3)
// ---------------------------------------------------------------------------

const dateOnly = (d: unknown): string | null => (d instanceof Date ? d.toISOString().slice(0, 10) : null);
const decimalText = (n: unknown): string => {
  const v = Number(n);
  return Number.isInteger(v) ? String(v) : String(Number(v.toFixed(3)));
};

interface StoredDocument {
  fiscalYear: string;
  firmCode: string;
  excelBlobPath: string | null;
  storedRoundedPaise: number;
  sheet: InvoiceSheetInput;
}

/** Reads an issued document, its firm and its lines, in the shape the Excel builder needs. */
export async function loadStoredDocument(documentId: number): Promise<StoredDocument | null> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('id', sql.BigInt, documentId)
    .query(`
      SELECT d.doc_type, d.doc_number, d.doc_date, d.fiscal_year, d.tax_mode, d.show_discount,
             d.bill_to_text, d.ship_to_text, d.po_number, d.po_date, d.dc_number, d.dc_date,
             d.grand_total, d.excel_blob_path, d.status,
             p.name AS party_name, p.billing_address, p.gstin AS party_gstin,
             f.code AS firm_code,
             -- The letterhead saved on the document; documents from before V005 use the firm's current details.
             COALESCE(d.firm_legal_name, f.legal_name) AS legal_name, COALESCE(d.firm_address, f.address) AS address,
             COALESCE(d.firm_phone, f.phone) AS phone, COALESCE(d.firm_gstin, f.gstin) AS gstin,
             -- The account saved on the invoice; older rows fall back to the firm's default account.
             COALESCE(d.bank_name, a.bank_name, f.bank_name) AS bank_name,
             COALESCE(d.bank_account_no, a.account_no, f.bank_account_no) AS bank_account_no,
             COALESCE(d.bank_ifsc, a.ifsc, f.bank_ifsc) AS bank_ifsc
        FROM billing.documents d
        JOIN billing.parties p ON p.party_id = d.party_id
        JOIN billing.firms   f ON f.firm_id  = d.firm_id
        LEFT JOIN billing.firm_bank_accounts a ON a.firm_id = d.firm_id AND a.is_default = 1
       WHERE d.document_id = @id;
      SELECT description, hsn_sac, quantity, unit, rate, discount_pct, gst_rate
        FROM billing.document_lines WHERE document_id = @id ORDER BY line_no;`);
  const sets = result.recordsets as unknown as Record<string, any>[][];
  const d = sets[0]?.[0];
  if (!d) return null;

  const billTo =
    d.bill_to_text ??
    [d.party_name, d.billing_address, d.party_gstin ? `GSTIN: ${d.party_gstin}` : null].filter(Boolean).join('\n');

  return {
    fiscalYear: d.fiscal_year,
    firmCode: d.firm_code,
    excelBlobPath: d.excel_blob_path,
    storedRoundedPaise: Math.round(Number(d.grand_total) * 100),
    sheet: {
      docType: d.doc_type as DocType,
      docNumber: d.doc_number,
      docDate: dateOnly(d.doc_date)!,
      firm: {
        legalName: d.legal_name,
        address: d.address,
        phone: d.phone,
        gstin: d.gstin,
        bankName: d.bank_name,
        bankAccountNo: d.bank_account_no,
        bankIfsc: d.bank_ifsc,
      },
      billToText: billTo,
      shipToText: d.ship_to_text,
      poNumber: d.po_number,
      poDate: dateOnly(d.po_date),
      dcNumber: d.dc_number,
      dcDate: dateOnly(d.dc_date),
      taxMode: d.tax_mode,
      showDiscount: Boolean(d.show_discount),
      cancelled: d.status === 'CANCELLED',
      lines: (sets[1] ?? []).map((l) => ({
        description: l.description,
        hsnSac: l.hsn_sac,
        quantity: decimalText(l.quantity),
        rate: Number(l.rate).toFixed(2),
        discountPct: Number(l.discount_pct) > 0 ? decimalText(l.discount_pct) : null,
        gstRate: Number(l.gst_rate),
      })),
    },
  };
}

/** Builds the Excel copy from the stored invoice, checks its totals, uploads it and records the path. */
export async function storeExcel(documentId: number): Promise<{ path: string; data: Uint8Array; fileName: string; onePage: boolean }> {
  const doc = await loadStoredDocument(documentId);
  if (!doc) throw new Error(`Document ${documentId} not found`);

  const book = await buildInvoiceWorkbook(doc.sheet);
  if (book.totals.roundedTotalPaise !== doc.storedRoundedPaise) {
    // Never publish a file whose total differs from the saved invoice.
    throw new Error(`Excel total ${book.totals.roundedTotalPaise} does not match stored total ${doc.storedRoundedPaise}`);
  }

  const path = invoiceBlobPath(doc.firmCode, doc.fiscalYear, book.fileName);
  await uploadFile(path, book.data, XLSX_MIME, {
    documentid: String(documentId),
    docno: `${doc.sheet.docType}-${doc.sheet.docNumber}`,
  });

  const pool = await getPool();
  await pool
    .request()
    .input('id', sql.BigInt, documentId)
    .input('path', sql.VarChar(300), path)
    .query('UPDATE billing.documents SET excel_blob_path = @path WHERE document_id = @id');

  return { path, data: book.data, fileName: book.fileName, onePage: book.onePage };
}

/** The stored Excel copy; rebuilt and stored if it is missing. */
export async function getExcelFile(documentId: number): Promise<{ data: Uint8Array; fileName: string } | null> {
  const doc = await loadStoredDocument(documentId);
  if (!doc) return null;
  if (doc.excelBlobPath) {
    const existing = await downloadFile(doc.excelBlobPath);
    if (existing) return { data: existing, fileName: doc.excelBlobPath.split('/').pop()! };
  }
  const stored = await storeExcel(documentId);
  return { data: stored.data, fileName: stored.fileName };
}

/**
 * The PDF, drawn on demand from the saved invoice and never stored (ADR 0002).
 * Only SQL is read; Blob Storage is not touched.
 */
export async function getPdfFile(documentId: number): Promise<{ data: Uint8Array; fileName: string; pages: number } | null> {
  const doc = await loadStoredDocument(documentId);
  if (!doc) return null;
  const pdf = await renderInvoicePdf(doc.sheet);
  if (pdf.totals.roundedTotalPaise !== doc.storedRoundedPaise) {
    // Same guard as the Excel copy: never hand out a file whose total differs from the saved invoice.
    throw new Error(`PDF total ${pdf.totals.roundedTotalPaise} does not match stored total ${doc.storedRoundedPaise}`);
  }
  return { data: pdf.data, fileName: pdf.fileName, pages: pdf.pages };
}
