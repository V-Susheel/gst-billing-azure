import { getPool, sql } from './db';
import { HttpError } from './http';
import type { PartyInput } from './validation';

/**
 * Lists the web page needs: firms (letterheads), customers and saved items.
 * Read-only except creating a customer from the invoice page.
 */

/** Active firms, each with its active bank accounts (default first). */
export async function listFirms() {
  const pool = await getPool();
  const result = await pool.request().query(`
    SELECT firm_id, code, legal_name, gstin, state_code, address, phone
      FROM billing.firms
     WHERE is_active = 1
     ORDER BY legal_name;
    SELECT a.bank_account_id, a.firm_id, a.label, a.bank_name, a.account_no, a.ifsc, a.is_default
      FROM billing.firm_bank_accounts a
      JOIN billing.firms f ON f.firm_id = a.firm_id AND f.is_active = 1
     WHERE a.is_active = 1
     ORDER BY a.is_default DESC, a.sort_order, a.label;`);
  const [firms = [], accounts = []] = result.recordsets as unknown as Record<string, any>[][];
  return firms.map((f) => ({
    ...f,
    bank_accounts: accounts.filter((a) => a.firm_id === f.firm_id).map(({ firm_id: _f, ...a }) => a),
  }));
}

export async function listParties(q?: string) {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('q', sql.NVarChar(102), q ? `%${q}%` : null)
    .query(`
      SELECT TOP (1000) party_id, name, gstin, state_code, billing_address, shipping_address, phone, is_customer, is_supplier
        FROM billing.parties
       WHERE (@q IS NULL OR name LIKE @q OR gstin LIKE @q)
       ORDER BY name`);
  return result.recordset;
}

export async function createParty(input: PartyInput) {
  const pool = await getPool();
  try {
    const result = await pool
      .request()
      .input('name', sql.NVarChar(200), input.name)
      .input('gstin', sql.Char(15), input.gstin)
      .input('state_code', sql.Char(2), input.stateCode)
      .input('billing_address', sql.NVarChar(500), input.billingAddress)
      .input('shipping_address', sql.NVarChar(500), input.shippingAddress)
      .input('phone', sql.VarChar(20), input.phone)
      .input('is_customer', sql.Bit, input.role === 'CUSTOMER')
      .input('is_supplier', sql.Bit, input.role === 'SUPPLIER')
      .query(`
        INSERT billing.parties (name, gstin, state_code, billing_address, shipping_address, phone, is_customer, is_supplier)
        OUTPUT INSERTED.party_id, INSERTED.name, INSERTED.gstin, INSERTED.state_code,
               INSERTED.billing_address, INSERTED.shipping_address, INSERTED.phone, INSERTED.is_customer, INSERTED.is_supplier
        VALUES (@name, @gstin, @state_code, @billing_address, @shipping_address, @phone, @is_customer, @is_supplier)`);
    return result.recordset[0];
  } catch (err) {
    const n = (err as { number?: number }).number;
    if (n === 2601 || n === 2627) throw new HttpError(409, 'A party with this GSTIN already exists');
    throw err;
  }
}

export async function listItems() {
  const pool = await getPool();
  const result = await pool.request().query(`
    SELECT item_id, name, hsn_sac, unit, default_rate, CAST(gst_rate AS FLOAT) AS gst_rate
      FROM billing.items
     WHERE is_active = 1
     ORDER BY name`);
  return result.recordset;
}
