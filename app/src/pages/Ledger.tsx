import { useCallback, useEffect, useState } from 'react';
import { formatINR } from '@shared/money';
import { ddmmyyyy } from '@shared/invoice';
import { STATUS_LABEL } from '@shared/ledger-rules';
import { fiscalYearOf } from '@shared/validation';
import { todayIso } from '../draft';
import { PaymentDialog } from '../components/PaymentDialog';
import { PurchaseBillDialog } from '../components/PurchaseBillDialog';
import type { Backend, Direction, Firm, OutstandingRow, Party, PaymentRow, PurchaseBillRow, Statement } from '../types';

type Tab = 'outstanding' | 'statement' | 'payments' | 'purchases';
type Dialog =
  | { kind: 'payment'; direction: Direction; partyId?: number }
  | { kind: 'allocate'; payment: PaymentRow }
  | { kind: 'bill' }
  | null;

const inr = (rupees: number) => formatINR(Math.round(Number(rupees) * 100));
/** Ledger style: Dr = the party owes the firm, Cr = the firm owes the party. */
const balance = (paise: number) =>
  paise === 0 ? '—' : <span className={paise > 0 ? 'dr' : 'cr'}>₹ {formatINR(Math.abs(paise))} {paise > 0 ? 'Dr' : 'Cr'}</span>;

function yearsBack(n: number) {
  const fy = fiscalYearOf(todayIso());
  return Array.from({ length: n }, (_, back) => {
    const start = Number(fy.slice(0, 4)) - back;
    return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
  });
}

/** The ledger: balances, party statements, payments and purchase bills (the Excel Ledger's sheets). */
export function Ledger({ backend, firm, parties, onPartiesChanged }: {
  backend: Backend;
  firm: Firm;
  parties: Party[];
  onPartiesChanged: () => Promise<void>;
}) {
  const years = yearsBack(3);
  const [tab, setTab] = useState<Tab>('outstanding');
  const [fy, setFy] = useState(years[0]!);
  const [partyId, setPartyId] = useState<number | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0); // bump to reload after a change
  const reload = () => setVersion((v) => v + 1);

  const openStatement = (id: number) => {
    setPartyId(id);
    setTab('statement');
  };
  const done = (text: string) => {
    setDialog(null);
    setMessage(text);
    reload();
  };

  return (
    <div>
      <nav className="subtabs">
        {([['outstanding', 'Outstanding'], ['statement', 'Party statement'], ['payments', 'Payments'], ['purchases', 'Purchases']] as [Tab, string][]).map(([t, label]) => (
          <button key={t} className={tab === t ? 'tab active' : 'tab'} onClick={() => { setTab(t); setMessage(null); setError(null); }}>{label}</button>
        ))}
      </nav>
      <div className="ledger">
        <div className="actions-bar">
          <label>Year
            <select value={fy} onChange={(e) => setFy(e.target.value)}>{years.map((y) => <option key={y} value={y}>FY {y}</option>)}</select>
          </label>
          {tab === 'statement' && (
            <label>Party
              <select value={partyId ?? ''} onChange={(e) => setPartyId(Number(e.target.value) || null)}>
                <option value="">Choose…</option>
                {[...parties].sort((a, b) => a.name.localeCompare(b.name)).map((p) => <option key={p.party_id} value={p.party_id}>{p.name}</option>)}
              </select>
            </label>
          )}
          <span className="spacer" />
          <button className="primary" onClick={() => setDialog({ kind: 'payment', direction: 'RECEIVED', partyId: partyId ?? undefined })}>Payment received</button>
          <button onClick={() => setDialog({ kind: 'payment', direction: 'PAID', partyId: partyId ?? undefined })}>Payment made</button>
          <button onClick={() => setDialog({ kind: 'bill' })}>Purchase bill</button>
          {tab === 'statement' && partyId && <button onClick={() => window.print()}>Print</button>}
        </div>
        {message && <p className="message ok" role="status">{message}</p>}
        {error && <p className="error">{error}</p>}

        {tab === 'outstanding' && <Outstanding backend={backend} firm={firm} fy={fy} version={version} onOpen={openStatement} onError={setError} />}
        {tab === 'statement' && (partyId
          ? <PartyStatement backend={backend} firm={firm} fy={fy} partyId={partyId} version={version} onError={setError} />
          : <p className="hint">Choose a party to see their statement.</p>)}
        {tab === 'payments' && (
          <Payments backend={backend} firm={firm} fy={fy} version={version} onError={setError}
            onAllocate={(p) => setDialog({ kind: 'allocate', payment: p })} onChanged={(t) => done(t)} />
        )}
        {tab === 'purchases' && <Purchases backend={backend} firm={firm} fy={fy} version={version} onError={setError} onChanged={(t) => done(t)} />}
      </div>

      {dialog?.kind === 'payment' && (
        <PaymentDialog backend={backend} firm={firm} parties={parties} direction={dialog.direction} partyId={dialog.partyId}
          onPartiesChanged={onPartiesChanged} onCancel={() => setDialog(null)} onDone={done} />
      )}
      {dialog?.kind === 'allocate' && (
        <PaymentDialog backend={backend} firm={firm} parties={parties} direction={dialog.payment.direction} existing={dialog.payment}
          onCancel={() => setDialog(null)} onDone={done} />
      )}
      {dialog?.kind === 'bill' && (
        <PurchaseBillDialog backend={backend} firm={firm} parties={parties} onPartiesChanged={onPartiesChanged}
          onCancel={() => setDialog(null)} onDone={done} />
      )}
    </div>
  );
}

/** Loads data for a tab, reloading when the year, party or `version` changes. */
function useLoad<T>(load: () => Promise<T>, deps: unknown[], onError: (m: string | null) => void) {
  const [data, setData] = useState<T | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(load, deps);
  useEffect(() => {
    let stale = false;
    setData(null);
    onError(null);
    run().then(
      (d) => !stale && setData(d),
      (err) => !stale && onError(err instanceof Error ? err.message : 'Could not load'),
    );
    return () => {
      stale = true;
    };
  }, [run, onError]);
  return data;
}

function Outstanding({ backend, firm, fy, version, onOpen, onError }: {
  backend: Backend; firm: Firm; fy: string; version: number; onOpen: (partyId: number) => void; onError: (m: string | null) => void;
}) {
  const rows = useLoad<OutstandingRow[]>(() => backend.outstanding(firm.firm_id, fy), [backend, firm.firm_id, fy, version], onError);
  if (!rows) return <p>Loading…</p>;
  if (!rows.length) return <p className="hint">Nothing recorded for FY {fy} yet.</p>;
  const sum = (k: keyof OutstandingRow) => rows.reduce((s, r) => s + Number(r[k]), 0);
  const toReceive = rows.filter((r) => r.closing_balance > 0).reduce((s, r) => s + Number(r.closing_balance), 0);
  const toPay = rows.filter((r) => r.closing_balance < 0).reduce((s, r) => s - Number(r.closing_balance), 0);
  return (
    <>
      <p className="hint">To receive: <b className="dr">₹ {inr(toReceive)}</b> · To pay: <b className="cr">₹ {inr(toPay)}</b> · Click a party for their statement.</p>
      <table className="results">
        <thead>
          <tr><th>Party</th><th className="num">Opening</th><th className="num">Invoiced</th><th className="num">Received + TDS</th>
            <th className="num">Purchased</th><th className="num">Paid</th><th className="num">Balance</th></tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.party_id}>
              <td><button className="link" onClick={() => onOpen(r.party_id)}>{r.party_name}</button></td>
              <td className="num">{r.opening_balance ? inr(r.opening_balance) : ''}</td>
              <td className="num">{r.total_invoiced ? inr(r.total_invoiced) : ''}</td>
              <td className="num">{r.total_received || r.total_tds ? inr(Number(r.total_received) + Number(r.total_tds)) : ''}</td>
              <td className="num">{r.total_purchased ? inr(r.total_purchased) : ''}</td>
              <td className="num">{r.total_paid ? inr(r.total_paid) : ''}</td>
              <td className="num">{balance(Math.round(Number(r.closing_balance) * 100))}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td>Total</td><td className="num">{inr(sum('opening_balance'))}</td><td className="num">{inr(sum('total_invoiced'))}</td>
            <td className="num">{inr(sum('total_received') + sum('total_tds'))}</td><td className="num">{inr(sum('total_purchased'))}</td>
            <td className="num">{inr(sum('total_paid'))}</td><td className="num">{balance(Math.round(sum('closing_balance') * 100))}</td>
          </tr>
        </tfoot>
      </table>
    </>
  );
}

function PartyStatement({ backend, firm, fy, partyId, version, onError }: {
  backend: Backend; firm: Firm; fy: string; partyId: number; version: number; onError: (m: string | null) => void;
}) {
  const st = useLoad<Statement>(() => backend.statement(firm.firm_id, partyId, fy), [backend, firm.firm_id, partyId, fy, version], onError);
  if (!st) return <p>Loading…</p>;
  return (
    <>
      <h3 className="print-title">{firm.legal_name} — statement of {st.partyName}, FY {st.fiscalYear}</h3>
      <table className="results">
        <thead><tr><th>Date</th><th>Particulars</th><th>Ref.</th><th className="num">Debit</th><th className="num">Credit</th><th className="num">Balance</th></tr></thead>
        <tbody>
          {st.rows.map((r, i) => (
            <tr key={i}>
              <td>{r.date ? ddmmyyyy(r.date) : ''}</td>
              <td>{r.details}</td>
              <td>{r.ref}</td>
              <td className="num">{r.debitPaise ? formatINR(r.debitPaise) : ''}</td>
              <td className="num">{r.creditPaise ? formatINR(r.creditPaise) : ''}</td>
              <td className="num">{balance(r.balancePaise)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr><td colSpan={5}>Closing balance {st.closingPaise > 0 ? '(to receive)' : st.closingPaise < 0 ? '(to pay)' : ''}</td><td className="num">{balance(st.closingPaise)}</td></tr>
        </tfoot>
      </table>
    </>
  );
}

function Payments({ backend, firm, fy, version, onAllocate, onChanged, onError }: {
  backend: Backend; firm: Firm; fy: string; version: number; onAllocate: (p: PaymentRow) => void;
  onChanged: (message: string) => void; onError: (m: string | null) => void;
}) {
  const rows = useLoad<PaymentRow[]>(() => backend.payments({ firmId: firm.firm_id, fiscalYear: fy }), [backend, firm.firm_id, fy, version], onError);
  async function voidIt(p: PaymentRow) {
    const reason = window.prompt(`Void this payment of ₹ ${inr(p.amount)} (${p.party_name})? It stays on record but stops counting.\n\nReason:`);
    if (!reason || reason.trim().length < 3) return;
    try {
      await backend.voidPayment(p.payment_id, reason.trim());
      onChanged('Payment voided.');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not void the payment');
    }
  }
  if (!rows) return <p>Loading…</p>;
  if (!rows.length) return <p className="hint">No payments in FY {fy} yet.</p>;
  return (
    <table className="results">
      <thead><tr><th>Date</th><th>Party</th><th></th><th className="num">Amount</th><th className="num">TDS</th><th>Mode / ref.</th><th>Settles</th><th className="num">Advance</th><th /></tr></thead>
      <tbody>
        {rows.map((p) => (
          <tr key={p.payment_id} className={p.is_void ? 'void' : ''} title={p.is_void ? `Voided: ${p.void_reason}` : p.notes ?? ''}>
            <td>{ddmmyyyy(p.payment_date)}</td>
            <td>{p.party_name}</td>
            <td>{p.direction === 'RECEIVED' ? 'Received' : 'Paid'}</td>
            <td className="num">{inr(p.amount)}</td>
            <td className="num">{Number(p.tds_amount) ? inr(p.tds_amount) : ''}</td>
            <td>{p.mode}{p.reference ? ` ${p.reference}` : ''}</td>
            <td>{p.settles ?? ''}</td>
            <td className="num">{!p.is_void && Number(p.advance) > 0 ? inr(p.advance) : ''}</td>
            <td className="actions">
              {!p.is_void && Number(p.advance) > 0 && <button onClick={() => onAllocate(p)}>Use advance</button>}
              {!p.is_void && <button onClick={() => voidIt(p)}>Void</button>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Purchases({ backend, firm, fy, version, onChanged, onError }: {
  backend: Backend; firm: Firm; fy: string; version: number; onChanged: (message: string) => void; onError: (m: string | null) => void;
}) {
  const rows = useLoad<PurchaseBillRow[]>(() => backend.purchaseBills({ firmId: firm.firm_id, fiscalYear: fy }), [backend, firm.firm_id, fy, version], onError);
  async function voidIt(b: PurchaseBillRow) {
    const reason = window.prompt(`Void purchase bill ${b.supplier_bill_no} from ${b.party_name}? It stays on record but stops counting.\n\nReason:`);
    if (!reason || reason.trim().length < 3) return;
    try {
      await backend.voidPurchaseBill(b.purchase_bill_id, reason.trim());
      onChanged('Purchase bill voided.');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not void the bill');
    }
  }
  if (!rows) return <p>Loading…</p>;
  if (!rows.length) return <p className="hint">No purchase bills in FY {fy} yet.</p>;
  return (
    <table className="results">
      <thead><tr><th>Date</th><th>Supplier</th><th>Bill no.</th><th className="num">Taxable</th><th className="num">GST</th><th className="num">Total</th><th className="num">Due</th><th>Status</th><th /></tr></thead>
      <tbody>
        {rows.map((b) => (
          <tr key={b.purchase_bill_id}>
            <td>{ddmmyyyy(b.bill_date)}</td>
            <td>{b.party_name}</td>
            <td>{b.supplier_bill_no}</td>
            <td className="num">{inr(b.basic_amount)}</td>
            <td className="num">{inr(b.gst_amount)}</td>
            <td className="num">{inr(b.total_amount)}</td>
            <td className="num">{Number(b.due_amount) > 0 ? inr(b.due_amount) : ''}</td>
            <td><span className={`badge ${b.payment_status}`}>{STATUS_LABEL[b.payment_status]}</span></td>
            <td className="actions"><button onClick={() => voidIt(b)}>Void</button></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
