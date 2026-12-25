import { useState } from 'react';
import { partySchema } from '@shared/validation';
import { stateName, statesForPicker } from '@shared/states';
import { ApiError } from '../backend/live';
import type { Backend, Party } from '../types';

/** Adds a customer without leaving the invoice. The state comes from the GSTIN when there is one. */
interface Props {
  backend: Backend;
  /** The firm's own state, preselected for unregistered customers (most are local). */
  homeStateCode: string;
  /** Customer (default) or supplier. */
  role?: 'CUSTOMER' | 'SUPPLIER';
  /** Prefills the name, e.g. what was typed in a payment's party box. */
  initialName?: string;
  onCancel: () => void;
  onCreated: (p: Party) => void;
}

export function NewCustomerDialog({ backend, homeStateCode, role = 'CUSTOMER', initialName = '', onCancel, onCreated }: Props) {
  const word = role === 'SUPPLIER' ? 'supplier' : 'customer';
  const [form, setForm] = useState({ name: initialName, gstin: '', stateCode: homeStateCode, billingAddress: '', shippingAddress: '', phone: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setForm({ ...form, [k]: e.target.value });
  const hasGstin = form.gstin.trim().length > 0;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    const parsed = partySchema.safeParse({ ...form, role, stateCode: hasGstin ? null : form.stateCode.trim() || null });
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      onCreated(await backend.createParty(parsed.data));
    } catch (err) {
      setMessage(err instanceof ApiError || err instanceof Error ? err.message : `Could not add the ${word}.`);
    } finally {
      setBusy(false);
    }
  }

  const err = (k: string) => (errors[k] ? <span className="field-error">{errors[k]}</span> : null);
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="new-customer-title">
      <form className="dialog" onSubmit={submit}>
        <h2 id="new-customer-title">New {word}</h2>
        <label>Name<input autoFocus value={form.name} onChange={set('name')} maxLength={200} />{err('name')}</label>
        <label>GSTIN <small>(leave empty if unregistered)</small>
          <input value={form.gstin} onChange={set('gstin')} maxLength={15} placeholder="36ABCDE1234F1Z5" style={{ textTransform: 'uppercase' }} />{err('gstin')}
        </label>
        {hasGstin ? (
          /^\d{2}/.test(form.gstin.trim()) && <p className="hint">State: {stateName(form.gstin.trim().slice(0, 2))} (from the GSTIN)</p>
        ) : (
          <label>State
            <select value={form.stateCode} onChange={set('stateCode')}>
              {statesForPicker(homeStateCode).map((s) => <option key={s.code} value={s.code}>{s.name} ({s.code})</option>)}
            </select>
            {err('stateCode')}
          </label>
        )}
        <label>Billing address<textarea rows={3} value={form.billingAddress} onChange={set('billingAddress')} maxLength={500} /></label>
        <label>Shipping address <small>(if different)</small><textarea rows={2} value={form.shippingAddress} onChange={set('shippingAddress')} maxLength={500} /></label>
        <label>Phone<input value={form.phone} onChange={set('phone')} maxLength={20} inputMode="tel" /></label>
        {message && <p className="error">{message}</p>}
        <div className="dialog-actions">
          <button type="button" onClick={onCancel}>Cancel</button>
          <button type="submit" className="primary" disabled={busy}>{busy ? 'Adding…' : `Add ${word}`}</button>
        </div>
      </form>
    </div>
  );
}
