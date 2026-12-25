import { useEffect, useMemo, useState } from 'react';
import { formatINR } from '@shared/money';
import { autoAllocate, toPaise } from '@shared/ledger-rules';
import { ddmmyyyy } from '@shared/invoice';
import { PAYMENT_MODES, paymentSchema } from '@shared/validation';
import { todayIso } from '../draft';
import { NewCustomerDialog } from './NewCustomerDialog';
import { PartyPicker, sameName } from './PartyPicker';
import type { Backend, Direction, Firm, OpenItem, Party, PaymentRow } from '../types';

const inr = (rupees: number) => formatINR(Math.round(rupees * 100));
const paiseOr0 = (v: string) => {
  try {
    return v.trim() ? toPaise(v) : 0;
  } catch {
    return NaN;
  }
};

interface Props {
  backend: Backend;
  firm: Firm;
  parties: Party[];
  direction: Direction;
  /** Start with this party (from a statement or an invoice). */
  partyId?: number;
  /** Start by settling this invoice (from the invoice page). */
  focusId?: number;
  /** Allocate the advance left on an earlier payment instead of recording a new one. */
  existing?: PaymentRow;
  /** Reloads the party list after a new customer/supplier is added here. */
  onPartiesChanged?: () => Promise<void>;
  onCancel: () => void;
  onDone: (message: string) => void;
}

/**
 * Record a payment received (or made) and choose what it settles. By default it settles the
 * oldest unpaid invoices first; amounts can be changed. Anything left over stays as an advance.
 */
export function PaymentDialog({ backend, firm, parties, direction, partyId, focusId, existing, onPartiesChanged, onCancel, onDone }: Props) {
  const received = direction === 'RECEIVED';
  const [partyText, setPartyText] = useState(() => parties.find((p) => p.party_id === (existing?.party_id ?? partyId))?.name ?? '');
  const [added, setAdded] = useState<Party | null>(null);
  const [addingParty, setAddingParty] = useState(false);
  // Matching ignores case, extra spaces and a trailing full stop ("Hacop Pumps Ltd." = "hacop pumps ltd").
  const party = [...parties, ...(added ? [added] : [])].find((p) => sameName(p.name, partyText)) ?? null;
  const [date, setDate] = useState(todayIso());
  const [amount, setAmount] = useState('');
  const [tds, setTds] = useState('');
  const [mode, setMode] = useState<(typeof PAYMENT_MODES)[number]>('NEFT');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<OpenItem[] | null>(null);
  const [alloc, setAlloc] = useState<Record<number, string>>({});
  const [manual, setManual] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Load the party's unpaid invoices (or bills), oldest first.
  useEffect(() => {
    setItems(null);
    setAlloc({});
    setManual(false);
    if (!party) return;
    let stale = false;
    backend.openItems(firm.firm_id, party.party_id, direction).then(
      (list) => {
        if (stale) return;
        // The invoice the dialog was opened from goes first.
        const ordered = focusId ? [...list.filter((i) => i.id === focusId), ...list.filter((i) => i.id !== focusId)] : list;
        setItems(ordered);
        const focus = ordered.find((i) => i.id === focusId);
        if (focus && !amount && !existing) setAmount(String(focus.due));
      },
      (err) => !stale && setError(err instanceof Error ? err.message : 'Could not load unpaid invoices'),
    );
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [party?.party_id, direction, firm.firm_id]);

  const availablePaise = existing
    ? Math.round(existing.advance * 100)
    : paiseOr0(amount) + (received ? paiseOr0(tds) : 0);

  // Until amounts are changed by hand, settle the oldest first as the amount is typed.
  useEffect(() => {
    if (manual || !items || Number.isNaN(availablePaise)) return;
    const auto = autoAllocate(availablePaise, items.map((i) => ({ id: i.id, duePaise: Math.round(i.due * 100) })));
    setAlloc(Object.fromEntries(auto.map((a) => [a.id, (a.paise / 100).toFixed(2)])));
  }, [availablePaise, items, manual]);

  const allocatedPaise = useMemo(
    () => Object.values(alloc).reduce((s, v) => s + (Number.isNaN(paiseOr0(v)) ? 0 : paiseOr0(v)), 0),
    [alloc],
  );
  const leftPaise = availablePaise - allocatedPaise;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const allocations = Object.entries(alloc)
      .filter(([, v]) => paiseOr0(v) > 0)
      .map(([id, v]) => ({ id: Number(id), amount: v.trim() }));
    if (leftPaise < 0) {
      setError('The amounts settled add up to more than the payment');
      return;
    }
    setBusy(true);
    try {
      if (existing) {
        if (!allocations.length) throw new Error('Enter an amount against at least one invoice');
        const r = await backend.allocatePayment(existing.payment_id, allocations);
        onDone(`Advance used. ₹ ${formatINR(r.advancePaise)} of it is still unused.`);
        return;
      }
      if (!party) {
        throw new Error(received
          ? 'Choose the customer who paid from the suggestions, or add them as a new customer'
          : 'Choose the supplier you paid from the suggestions, or add them as a new supplier');
      }
      const parsed = paymentSchema.safeParse({
        firmId: firm.firm_id, partyId: party.party_id, direction, paymentDate: date, amount, tdsAmount: received ? tds || '0' : '0',
        mode, reference, notes, allocations,
      });
      if (!parsed.success) throw new Error(parsed.error.issues.map((i) => i.message).join('. '));
      const r = await backend.recordPayment(parsed.data);
      onDone(
        `${received ? 'Payment received' : 'Payment made'} recorded` +
          (r.advancePaise > 0 ? `; ₹ ${formatINR(r.advancePaise)} kept as an advance.` : '.'),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the payment');
      setBusy(false);
    }
  }

  const itemWord = received ? 'invoice' : 'bill';
  if (addingParty) {
    return (
      <NewCustomerDialog
        backend={backend}
        homeStateCode={firm.state_code}
        role={received ? 'CUSTOMER' : 'SUPPLIER'}
        initialName={partyText.trim()}
        onCancel={() => setAddingParty(false)}
        onCreated={async (p) => {
          setAdded(p);
          setPartyText(p.name);
          setAddingParty(false);
          await onPartiesChanged?.();
        }}
      />
    );
  }
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="pay-title">
      <form className="dialog wide" onSubmit={submit}>
        <h2 id="pay-title">
          {existing ? `Use advance of ₹ ${inr(existing.advance)} from ${existing.party_name}` : received ? 'Payment received' : 'Payment made'}
        </h2>

        {!existing && (
          <>
            <label>{received ? 'Received from' : 'Paid to'}
              <PartyPicker
                parties={[...parties, ...(added && !parties.some((p) => p.party_id === added.party_id) ? [added] : [])]}
                value={partyText}
                onChange={setPartyText}
                onPick={(p) => setPartyText(p.name)}
                prefer={received ? 'CUSTOMER' : 'SUPPLIER'}
                onAddNew={() => setAddingParty(true)}
                ariaLabel={received ? 'Received from' : 'Paid to'}
                autoFocus={!partyText}
              />
            </label>
            {partyText.trim() && !party && (
              <p className="hint">Not in your list yet: pick a name, or choose “+ Add … as a new {received ? 'customer' : 'supplier'}” at the end of the list.</p>
            )}
            <div className="row">
              <label>Date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
              <label>Amount {received ? 'received' : 'paid'} (₹)
                <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus={!!partyText} placeholder="0.00" />
              </label>
              {received && (
                <label title="Tax the customer deducted (Form 16A / 26AS). It counts towards the invoice.">TDS deducted (₹)
                  <input inputMode="decimal" value={tds} onChange={(e) => setTds(e.target.value)} placeholder="0.00" />
                </label>
              )}
            </div>
            <div className="row">
              <label>Mode
                <select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
                  {PAYMENT_MODES.map((m) => <option key={m} value={m}>{m === 'CHEQUE' ? 'Cheque' : m === 'CASH' ? 'Cash' : m === 'OTHER' ? 'Other' : m}</option>)}
                </select>
              </label>
              <label className="grow">{mode === 'CHEQUE' ? 'Cheque no.' : 'UTR / reference'}
                <input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100} />
              </label>
            </div>
          </>
        )}

        {party && (
          <div className="settle">
            <div className="settle-head">
              <b>Settles</b>
              {items && items.length > 0 && (
                <button type="button" className="link" onClick={() => setManual(false)}>Oldest first</button>
              )}
            </div>
            {items === null && <p className="hint">Loading unpaid {itemWord}s…</p>}
            {items?.length === 0 && <p className="hint">No unpaid {itemWord}s. The whole amount is kept as an advance.</p>}
            {items && items.length > 0 && (
              <table className="settle-table">
                <thead><tr><th>{received ? 'Invoice' : 'Bill'}</th><th>Date</th><th className="num">Still due</th><th className="num">Settle now</th></tr></thead>
                <tbody>
                  {items.map((i) => (
                    <tr key={i.id}>
                      <td>{i.ref}</td>
                      <td>{ddmmyyyy(i.date)}</td>
                      <td className="num">₹ {inr(i.due)}</td>
                      <td className="num">
                        <input inputMode="decimal" value={alloc[i.id] ?? ''} aria-label={`Settle ${i.ref}`}
                          onChange={(e) => { setManual(true); setAlloc({ ...alloc, [i.id]: e.target.value }); }}
                          className={paiseOr0(alloc[i.id] ?? '') > Math.round(i.due * 100) ? 'invalid' : ''} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {!Number.isNaN(availablePaise) && availablePaise > 0 && (
              <p className={leftPaise < 0 ? 'error' : 'hint'}>
                Settling ₹ {formatINR(allocatedPaise)} of ₹ {formatINR(availablePaise)}
                {leftPaise > 0 && ` — ₹ ${formatINR(leftPaise)} stays as an advance`}
                {leftPaise < 0 && ` — ₹ ${formatINR(-leftPaise)} more than the payment`}
              </p>
            )}
          </div>
        )}

        {!existing && <label>Note <small>(optional)</small><input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} /></label>}
        {error && <p className="error">{error}</p>}
        <div className="dialog-actions">
          <button type="button" onClick={onCancel} disabled={busy}>Cancel</button>
          {/* Wait for the unpaid list, so a quick Save can't turn a payment into an advance by accident. */}
          <button type="submit" className="primary" disabled={busy || (party !== null && items === null)}>
            {busy ? 'Saving…' : existing ? 'Use advance' : 'Save payment'}
          </button>
        </div>
      </form>
    </div>
  );
}
