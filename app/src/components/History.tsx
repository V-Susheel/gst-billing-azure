import { useState } from 'react';
import { formatINR } from '@shared/money';
import type { Backend, DocDetail, Revision } from '../types';

const when = (iso: string) => {
  const d = new Date(iso.endsWith('Z') || iso.includes('+') ? iso : `${iso}Z`); // stored in UTC
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
};

/** "Changed 2 times" with the list of earlier versions on request. */
export function History({ backend, doc }: { backend: Backend; doc: DocDetail }) {
  const [rows, setRows] = useState<Revision[] | null>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function toggle() {
    setOpen(!open);
    if (!rows) {
      try {
        setRows(await backend.revisions(doc.documentId));
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not load the history.');
      }
    }
  }

  const changes = doc.revision - 1;
  return (
    <div className="notice history">
      Changed {changes} {changes === 1 ? 'time' : 'times'}
      {doc.updatedAt && <> — last on {when(doc.updatedAt)}{doc.updatedBy ? ` by ${doc.updatedBy}` : ''}</>}.{' '}
      <button className="link" onClick={toggle}>{open ? 'Hide history' : 'Show history'}</button>
      {open && error && <p className="error">{error}</p>}
      {open && rows && (
        <table className="history-table">
          <thead><tr><th>Version</th><th>Replaced on</th><th>By</th><th>Reason</th><th className="num">Total then</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.revision}>
                <td>{r.revision}</td>
                <td>{when(r.changed_at)}</td>
                <td>{r.changed_by}</td>
                <td>{r.reason ?? ''}</td>
                <td className="num">{r.grand_total === null ? '' : `₹ ${formatINR(Math.round(Number(r.grand_total) * 100))}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
