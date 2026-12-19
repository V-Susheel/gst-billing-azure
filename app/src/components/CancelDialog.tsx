import { useState } from 'react';

/** Asks for a reason before cancelling. Cancelling can't be undone; the number stays used. */
export function CancelDialog({ docNo, label, onCancel, onConfirm }: {
  docNo: string;
  label: string;
  onCancel: () => void;
  onConfirm: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (reason.trim().length < 3) {
      setError('Give a short reason for cancelling');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onConfirm(reason.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not cancel. Please try again.');
      setBusy(false);
    }
  }

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="cancel-title">
      <form className="dialog" onSubmit={submit}>
        <h2 id="cancel-title">Cancel {label.toLowerCase()} {docNo}?</h2>
        <p className="hint">
          The {label.toLowerCase()} stays in the list marked CANCELLED and its number is not reused, as GST rules expect.
          This can't be undone; to bill again, use Copy as new.
        </p>
        <label>Reason<input autoFocus value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="e.g. order cancelled by customer" /></label>
        {error && <p className="error">{error}</p>}
        <div className="dialog-actions">
          <button type="button" onClick={onCancel} disabled={busy}>Keep it</button>
          <button type="submit" className="danger-solid" disabled={busy}>{busy ? 'Cancelling…' : `Cancel ${label.toLowerCase()}`}</button>
        </div>
      </form>
    </div>
  );
}
