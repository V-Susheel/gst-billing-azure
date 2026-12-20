import { useEffect, useState } from 'react';
import { formatINR } from '@shared/money';
import { ddmmyyyy, TITLES, type DocType } from '@shared/invoice';
import { fiscalYearOf } from '@shared/validation';
import { saveFile } from '../download';
import { STATUS_LABEL } from '@shared/ledger-rules';
import { todayIso } from '../draft';
import type { Backend, DocDetail, DocSummary, FileFormat, Firm } from '../types';

/** Every saved invoice for the firm: search, open, download again. */
export function InvoiceList({ backend, firm, onOpen }: { backend: Backend; firm: Firm; onOpen: (doc: DocDetail) => void }) {
  const currentFy = fiscalYearOf(todayIso());
  const years = [0, 1, 2].map((back) => {
    const start = Number(currentFy.slice(0, 4)) - back;
    return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
  });
  const [fiscalYear, setFiscalYear] = useState(currentFy);
  const [docType, setDocType] = useState<DocType | ''>('');
  const [q, setQ] = useState('');
  const [payment, setPayment] = useState<'' | 'DUE' | 'PAID'>('');
  const [rows, setRows] = useState<DocSummary[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    setError(null);
    const timer = setTimeout(async () => {
      try {
        const found = await backend.search({
          firmId: firm.firm_id, fiscalYear: fiscalYear || undefined, docType: docType || undefined, q, payment: payment || undefined,
        });
        if (!stale) setRows(found);
      } catch (err) {
        if (!stale) setError(err instanceof Error ? err.message : 'Could not load invoices.');
      }
    }, q ? 300 : 0); // wait for typing to pause before searching
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [backend, firm.firm_id, fiscalYear, docType, q, payment]);

  async function download(r: DocSummary, format: FileFormat) {
    setBusy(`${r.document_id}:${format}`);
    try {
      const file = await backend.downloadFile({ documentId: r.document_id, docType: r.doc_type, docNumber: r.doc_number }, format);
      saveFile(file.blob, file.fileName);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Download failed.');
    } finally {
      setBusy(null);
    }
  }

  async function open(r: DocSummary) {
    setBusy(`${r.document_id}:open`);
    try {
      onOpen(await backend.getDocument(r.document_id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open the invoice.');
      setBusy(null);
    }
  }

  return (
    <div className="list">
      <div className="filters">
        <label>Year
          <select value={fiscalYear} onChange={(e) => setFiscalYear(e.target.value)}>
            {years.map((y) => <option key={y} value={y}>FY {y}</option>)}
            <option value="">All years</option>
          </select>
        </label>
        <label>Type
          <select value={docType} onChange={(e) => setDocType(e.target.value as DocType | '')}>
            <option value="">All</option>
            {(['INV', 'QUO', 'PRO'] as DocType[]).map((d) => <option key={d} value={d}>{TITLES[d].label}</option>)}
          </select>
        </label>
        <label>Payment
          <select value={payment} onChange={(e) => setPayment(e.target.value as '' | 'DUE' | 'PAID')}>
            <option value="">All</option>
            <option value="DUE">Not fully paid</option>
            <option value="PAID">Paid</option>
          </select>
        </label>
        <label className="grow">Search
          <input type="search" placeholder="Customer, number or amount" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
      </div>
      {error && <p className="error">{error}</p>}
      {rows === null && !error && <p>Loading…</p>}
      {rows?.length === 0 && <p>No invoices found.</p>}
      {rows && rows.length > 0 && (
        <table className="results">
          <thead>
            <tr><th>Number</th><th>Date</th><th>Customer</th><th className="num">Amount</th><th>Payment</th><th /></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.document_id} className={r.status === 'CANCELLED' ? 'cancelled' : ''}>
                <td><button className="link" onClick={() => open(r)}>{r.doc_no}</button></td>
                <td>{ddmmyyyy(r.doc_date.slice(0, 10))}</td>
                <td>{r.party_name}</td>
                <td className="num">₹ {formatINR(Math.round(Number(r.grand_total) * 100))}</td>
                <td>
                  {r.payment_status && (
                    <span className={`badge ${r.payment_status}`} title={r.payment_status !== 'PAID' ? `Due ₹ ${formatINR(Math.round(Number(r.due_amount) * 100))}` : ''}>
                      {STATUS_LABEL[r.payment_status]}
                      {r.payment_status === 'PART_PAID' && ` · due ₹ ${formatINR(Math.round(Number(r.due_amount) * 100))}`}
                    </span>
                  )}
                </td>
                <td className="actions">
                  <button onClick={() => download(r, 'pdf')} disabled={busy !== null}>{busy === `${r.document_id}:pdf` ? '…' : 'PDF'}</button>
                  <button onClick={() => download(r, 'xlsx')} disabled={busy !== null}>{busy === `${r.document_id}:xlsx` ? '…' : 'Excel'}</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
