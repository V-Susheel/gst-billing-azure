import { calculateDocument } from './money';
import { amountInWords } from './words';
import { fiscalYearOf, type DocumentInput } from './validation';
import { getPool, sql } from './db';

const toRupees = (paise: number) => paise / 100;

export interface SavedDocument {
  documentId: number;
  docNo: string;
  docNumber: number;
  fiscalYear: string;
  grandTotal: number;
  roundedTotal: number;
  amountInWords: string;
}

/**
 * Saves and issues a document in one transaction: allocates the next number,
 * writes the header with frozen totals, then the lines. All amounts are
 * computed here from the inputs; totals sent by the browser are never trusted.
 */
export async function createDocument(input: DocumentInput, createdBy: string): Promise<SavedDocument> {
  const totals = calculateDocument(input.lines, { taxMode: input.taxMode, showDiscount: input.showDiscount });
  const fiscalYear = fiscalYearOf(input.docDate);
  const words = amountInWords(totals.roundedTotalPaise);

  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);
  try {
    const seq = await new sql.Request(tx)
      .input('firm_id', sql.Int, input.firmId)
      .input('doc_type', sql.Char(3), input.docType)
      .input('fiscal_year', sql.Char(7), fiscalYear)
      .output('next', sql.Int)
      .execute('billing.usp_next_doc_number');
    const docNumber = seq.output.next as number;

    const header = await new sql.Request(tx)
      .input('firm_id', sql.Int, input.firmId)
      .input('party_id', sql.Int, input.partyId)
      .input('doc_type', sql.Char(3), input.docType)
      .input('fiscal_year', sql.Char(7), fiscalYear)
      .input('doc_number', sql.Int, docNumber)
      .input('doc_date', sql.Date, input.docDate)
      .input('source_document_id', sql.BigInt, input.sourceDocumentId ?? null)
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
      .input('amount_in_words', sql.NVarChar(300), words)
      .input('created_by', sql.NVarChar(200), createdBy).query<{ document_id: number; doc_no: string }>(`
        INSERT billing.documents (
          firm_id, party_id, doc_type, fiscal_year, doc_number, doc_date, status, source_document_id,
          bill_to_text, ship_to_text, po_number, po_date, dc_number, dc_date, notes, show_discount, tax_mode,
          gross_amount, discount_amount, taxable_amount, cgst_amount, sgst_amount, igst_amount,
          round_off, grand_total, amount_in_words, created_by, issued_at)
        OUTPUT INSERTED.document_id, INSERTED.doc_no
        VALUES (
          @firm_id, @party_id, @doc_type, @fiscal_year, @doc_number, @doc_date, 'ISSUED', @source_document_id,
          @bill_to_text, @ship_to_text, @po_number, @po_date, @dc_number, @dc_date, @notes, @show_discount, @tax_mode,
          @gross_amount, @discount_amount, @taxable_amount, @cgst_amount, @sgst_amount, @igst_amount,
          @round_off, @grand_total, @amount_in_words, @created_by, SYSUTCDATETIME())`);

    const row = header.recordset[0];
    if (!row) throw new Error('Insert returned no row');

    for (const [i, line] of input.lines.entries()) {
      const calc = totals.lines[i]!;
      const half = input.taxMode === 'GST' ? Math.ceil(calc.gstPaise / 2) : 0;
      await new sql.Request(tx)
        .input('document_id', sql.BigInt, row.document_id)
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

    await tx.commit();
    return {
      documentId: row.document_id,
      docNo: row.doc_no,
      docNumber,
      fiscalYear,
      grandTotal: toRupees(totals.grandTotalPaise),
      roundedTotal: toRupees(totals.roundedTotalPaise),
      amountInWords: words,
    };
  } catch (err) {
    await tx.rollback().catch(() => undefined);
    throw err;
  }
}

export async function getDocument(documentId: number) {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('id', sql.BigInt, documentId)
    .query(`
      SELECT d.*, p.name AS party_name, p.gstin AS party_gstin
        FROM billing.documents d JOIN billing.parties p ON p.party_id = d.party_id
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
    .query(`
      SELECT TOP (200) d.document_id, d.doc_no, d.doc_number, d.doc_type, d.doc_date, d.status,
             d.grand_total, p.name AS party_name
        FROM billing.documents d JOIN billing.parties p ON p.party_id = d.party_id
       WHERE d.firm_id = @firm_id
         AND (@fy   IS NULL OR d.fiscal_year = @fy)
         AND (@type IS NULL OR d.doc_type = @type)
         AND (@from IS NULL OR d.doc_date >= @from)
         AND (@to   IS NULL OR d.doc_date <= @to)
         AND (@q IS NULL OR p.name LIKE @q OR d.doc_no LIKE @q
              OR CAST(d.doc_number AS VARCHAR(10)) LIKE @q OR CAST(d.grand_total AS VARCHAR(20)) LIKE @q)
       ORDER BY d.doc_date DESC, d.doc_number DESC`);
  return result.recordset;
}
