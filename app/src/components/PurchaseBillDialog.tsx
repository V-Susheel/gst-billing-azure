import { useState } from 'react';
import { formatINR } from '@shared/money';
import { toPaise } from '@shared/ledger-rules';
import { purchaseBillSchema } from '@shared/validation';
import { todayIso } from '../draft';
import { NewCustomerDialog } from './NewCustomerDialog';
import type { Backend, Firm, Party } from '../types';

const RATES = [0, 5, 12, 18, 28, 40];

/** A supplier's bill, as in the Purchase sheet: bill no., date, taxable amount and GST. */
export function PurchaseBillDialog({ backend, firm, parties, onPartiesChanged, onCancel, onDone }: {
  backend: Backend;
  firm: Firm;
  parties: Party[];
  onPartiesChanged: () => Promise<void>;
  onCancel: () => void;
  onDone: (message: string) => void;
}) {
  const [supplierText, setSupplierText] = useState('');
  const [billNo, setBillNo] = useState('');
  const [date, setDate] = useState(todayIso());
  const [taxable, setTaxable] = useState('');
  const [gst, setGst] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const supplier = parties.find((p) => p.name.toLowerCase() === supplierText.trim().toLowerCase());
  const sorted = [...parties].sort((a, b) => Number(b.is_supplier ?? 0) - Number(a.is_supplier ?? 0) || a.name.localeCompare(b.name));

  let totalText = '';
  try {
    if (taxable.trim()) totalText = formatINR(toPaise(taxable) + (gst.trim() ? toPaise(gst) : 0));
  } catch {
    totalText = '';
  }

  /** Fills GST from a rate, the way most bills are worked out. */
  function gstAt(rate: number) {
    try {
      setGst(((Math.round(toPaise(taxable) * rate) / 100) / 100).toFixed(2));
    } catch {
      setError('Enter the taxable amount first');
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!supplier) {
      setError('Choose the supplier, or add a new one');
      return;
    }
    const parsed = purchaseBillSchema.safeParse({
      firmId: firm.firm_id, partyId: supplier.party_id, supplierBillNo: billNo, billDate: date,
      taxableAmount: taxable, gstAmount: gst || '0', notes,
    });
    if (!parsed.success) {
      setError(parsed.error.issues.map((i) => i.message).join('. '));
      return;
    }
    setBusy(true);
    try {
      await backend.createPurchaseBill(parsed.data);
      onDone(`Purchase bill ${billNo} from ${supplier.name} saved.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the bill');
      setBusy(false);
    }
  }

  if (adding) {
    return (
      <NewCustomerDialog
        backend={backend}
        homeStateCode={firm.state_code}
        role="SUPPLIER"
        onCancel={() => setAdding(false)}
        onCreated={async (p) => {
          await onPartiesChanged();
          setSupplierText(p.name);
          setAdding(false);
        }}
      />
    );
  }

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="pb-title">
      <form className="dialog wide" onSubmit={submit}>
        <h2 id="pb-title">Purchase bill</h2>
        <label>Supplier
          <span className="inline">
            <input list="pb-suppliers" value={supplierText} onChange={(e) => setSupplierText(e.target.value)} autoFocus placeholder="Type a name…" />
            <button type="button" className="link" onClick={() => setAdding(true)}>+ New supplier</button>
          </span>
          <datalist id="pb-suppliers">{sorted.map((p) => <option key={p.party_id} value={p.name}>{p.gstin ?? ''}</option>)}</datalist>
        </label>
        <div className="row">
          <label className="grow">Supplier's bill no.<input value={billNo} onChange={(e) => setBillNo(e.target.value)} maxLength={50} /></label>
          <label>Bill date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        </div>
        <div className="row">
          <label>Taxable amount (₹)<input inputMode="decimal" value={taxable} onChange={(e) => setTaxable(e.target.value)} placeholder="0.00" /></label>
          <label>GST (₹)
            <input inputMode="decimal" value={gst} onChange={(e) => setGst(e.target.value)} placeholder="0.00" />
          </label>
          <label>Total<span className="total">{totalText ? `₹ ${totalText}` : '—'}</span></label>
        </div>
        <p className="hint">
          GST at:{' '}
          {RATES.map((r) => <button key={r} type="button" className="chip" onClick={() => gstAt(r)}>{r}%</button>)}
        </p>
        <label>Note <small>(optional)</small><input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} /></label>
        {error && <p className="error">{error}</p>}
        <div className="dialog-actions">
          <button type="button" onClick={onCancel} disabled={busy}>Cancel</button>
          <button type="submit" className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save bill'}</button>
        </div>
      </form>
    </div>
  );
}
