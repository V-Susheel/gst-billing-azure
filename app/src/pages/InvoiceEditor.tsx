import { useEffect, useMemo, useState } from 'react';
import { ALLOWED_GST_RATES, formatINR } from '@shared/money';
import { amountInWords } from '@shared/words';
import { TITLES, ddmmyyyy } from '@shared/invoice';
import type { DocType } from '@shared/invoice';
import { ApiError } from '../backend/live';
import { saveFile } from '../download';
import {
  applyItem, billToFor, defaultBankId, draftFrom, emptyLine, isBlank, liveTotals, newDraft, shipToFor, taxModeFor, todayIso,
  toDocumentInput, type Draft, type DraftLine, type FieldErrors,
} from '../draft';
import { NewCustomerDialog } from '../components/NewCustomerDialog';
import type { Backend, DocDetail, DocRef, FileFormat, Firm, Item, Party } from '../types';

export type EditorStart = { kind: 'new' } | { kind: 'view'; doc: DocDetail } | { kind: 'copy'; doc: DocDetail };

interface Props {
  backend: Backend;
  firm: Firm;
  parties: Party[];
  items: Item[];
  start: EditorStart;
  onPartiesChanged: () => Promise<void>;
  onNew: () => void;
  onCopy: (doc: DocDetail) => void;
}

const DOC_TYPES: DocType[] = ['INV', 'QUO', 'PRO'];

/** The invoice editor, laid out like the Excel sheet: letterhead, details, item grid, totals. */
export function InvoiceEditor({ backend, firm, parties, items, start, onPartiesChanged, onNew, onCopy }: Props) {
  const [draft, setDraft] = useState<Draft>(() => {
    if (start.kind === 'new') return newDraft('INV', firm);
    const d = draftFrom(start.doc);
    if (start.kind === 'copy') {
      d.docDate = todayIso();
      d.poNumber = d.poDate = d.dcNumber = d.dcDate = '';
      d.lines.push(emptyLine());
      // Keep the same bank account if the firm still uses it.
      if (!firm.bank_accounts.some((a) => a.bank_account_id === d.bankAccountId)) d.bankAccountId = defaultBankId(firm);
    }
    return d;
  });
  const [saved, setSaved] = useState<(DocRef & { docNo: string }) | null>(
    start.kind === 'view' ? { documentId: start.doc.documentId, docType: start.doc.docType, docNumber: start.doc.docNumber, docNo: start.doc.docNo } : null,
  );
  const [attempted, setAttempted] = useState(false); // show field errors only after the first Save
  const [serverErrors, setServerErrors] = useState<FieldErrors>({});
  const [message, setMessage] = useState<{ kind: 'ok' | 'error' | 'invalid'; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [addingCustomer, setAddingCustomer] = useState(false);
  const [customerText, setCustomerText] = useState(() =>
    start.kind === 'new' ? '' : (parties.find((p) => p.party_id === start.doc.partyId)?.name ?? start.doc.partyName),
  );
  const readOnly = saved !== null;
  const { title, label } = TITLES[draft.docType];
  const calc = useMemo(() => liveTotals(draft), [draft]);
  // After a Save attempt, errors follow the typing: fixing a field clears its message at once.
  const errors = useMemo<FieldErrors>(() => {
    if (!attempted) return serverErrors;
    const r = toDocumentInput(draft, firm.firm_id);
    return { ...serverErrors, ...('errors' in r ? r.errors : {}) };
  }, [attempted, draft, firm.firm_id, serverErrors]);

  // Warn before leaving with an unsaved invoice.
  useEffect(() => {
    if (!dirty || readOnly) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, readOnly]);

  const update = (patch: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setDirty(true);
    setServerErrors({});
  };
  const updateLine = (key: number, patch: Partial<DraftLine>) => {
    setDraft((d) => {
      let lines = d.lines.map((l) => (l.key === key ? { ...l, ...patch } : l));
      if ('description' in patch) lines = lines.map((l) => (l.key === key ? applyItem(l, items) : l));
      // Typing in the last row opens a new one, like moving down in Excel.
      const last = lines[lines.length - 1]!;
      if (!isBlank(last) && lines.length < 60) lines = [...lines, emptyLine(last.gstRate)];
      return { ...d, lines };
    });
    setDirty(true);
    setServerErrors({});
  };
  const removeLine = (key: number) => {
    setDraft((d) => ({ ...d, lines: d.lines.length > 1 ? d.lines.filter((l) => l.key !== key) : [emptyLine()] }));
    setDirty(true);
  };

  const pickCustomer = (name: string) => {
    setCustomerText(name);
    const party = parties.find((p) => p.name.toLowerCase() === name.trim().toLowerCase());
    if (!party) {
      update({ partyId: null });
      return;
    }
    update({ partyId: party.party_id, billToText: billToFor(party), shipToText: shipToFor(party), taxMode: taxModeFor(firm, party) });
  };

  async function save() {
    setMessage(null);
    setAttempted(true);
    const result = toDocumentInput(draft, firm.firm_id);
    if ('errors' in result) {
      setMessage({ kind: 'invalid', text: 'Please check the fields marked in red.' });
      return;
    }
    setBusy('save');
    try {
      const s = await backend.createDocument(result.input);
      setSaved({ documentId: s.documentId, docType: draft.docType, docNumber: s.docNumber, docNo: s.docNo });
      setDirty(false);
      setMessage({ kind: 'ok', text: `Saved ${s.docNo} for ₹ ${formatINR(Math.round(s.roundedTotal * 100))}.` });
    } catch (err) {
      if (err instanceof ApiError && err.fields.length) {
        setServerErrors(Object.fromEntries(err.fields.map((f) => [f.path, f.message])));
      }
      setMessage({ kind: 'error', text: err instanceof Error ? err.message : 'Could not save. Please try again.' });
    } finally {
      setBusy(null);
    }
  }

  async function download(format: FileFormat) {
    if (!saved) return;
    setBusy(format);
    try {
      const file = await backend.downloadFile(saved, format);
      saveFile(file.blob, file.fileName);
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof Error ? err.message : 'Download failed. Please try again.' });
    } finally {
      setBusy(null);
    }
  }

  const err = (key: string) => (errors[key] ? <span className="field-error">{errors[key]}</span> : null);
  const t = calc.totals;
  const discount = draft.showDiscount;
  const addressLines = firm.address.split(/\r?\n/).filter((s) => s.trim());

  return (
    <div className="editor">
      <div className="toolbar">
        {!readOnly && (
          <button className="primary" onClick={save} disabled={busy !== null}>
            {busy === 'save' ? 'Saving…' : `Save ${label.toLowerCase()}`}
          </button>
        )}
        {readOnly && (
          <>
            <button className="primary" onClick={() => download('pdf')} disabled={busy !== null}>
              {busy === 'pdf' ? 'Preparing PDF…' : 'Download PDF'}
            </button>
            <button onClick={() => download('xlsx')} disabled={busy !== null}>
              {busy === 'xlsx' ? 'Preparing Excel…' : 'Download Excel'}
            </button>
            <button onClick={async () => onCopy(await backend.getDocument(saved.documentId))} disabled={busy !== null}>
              Copy as new
            </button>
            <button onClick={onNew}>New invoice</button>
          </>
        )}
        {message && !(message.kind === 'invalid' && !Object.keys(errors).length) && (
          <span className={`message ${message.kind === 'ok' ? 'ok' : 'error'}`} role="status">{message.text}</span>
        )}
      </div>

      <fieldset className="sheet" disabled={readOnly}>
        {/* Letterhead, as on the printed invoice */}
        <div className="letterhead">
          <div className="firm-name">{firm.legal_name.toUpperCase()}</div>
          {addressLines.map((l) => <div key={l}>{l}</div>)}
          {firm.phone && <div className="serif bold">MOBILE NO. {firm.phone}</div>}
          <div className="bold">GSTIN NO. {firm.gstin}</div>
        </div>
        <div className="doc-title">
          {readOnly ? (
            title
          ) : (
            <select aria-label="Document type" value={draft.docType} onChange={(e) => update({ docType: e.target.value as DocType })}>
              {DOC_TYPES.map((d) => <option key={d} value={d}>{TITLES[d].title}</option>)}
            </select>
          )}
        </div>

        <div className="meta">
          <label>{label} No.<span className="value">{saved ? saved.docNumber : <em>given on save</em>}</span></label>
          <label>PO No.<input value={draft.poNumber} maxLength={50} onChange={(e) => update({ poNumber: e.target.value })} /></label>
          <label>DC No.<input value={draft.dcNumber} maxLength={50} onChange={(e) => update({ dcNumber: e.target.value })} /></label>
          <label>{label} Date<DateField value={draft.docDate} readOnly={readOnly} onChange={(v) => update({ docDate: v })} />{err('docDate')}</label>
          <label>PO Date<DateField value={draft.poDate} readOnly={readOnly} onChange={(v) => update({ poDate: v })} />{err('poDate')}</label>
          <label>DC Date<DateField value={draft.dcDate} readOnly={readOnly} onChange={(v) => update({ dcDate: v })} />{err('dcDate')}</label>
        </div>

        <div className="parties">
          <div>
            <div className="party-head">
              <b>Details of Receiver / Billed to:</b>
              {!readOnly && (
                <span className="customer-pick">
                  <input
                    list="customers"
                    placeholder="Type a customer name…"
                    value={customerText}
                    onChange={(e) => pickCustomer(e.target.value)}
                    aria-label="Customer"
                    className={errors.partyId ? 'invalid' : ''}
                  />
                  <datalist id="customers">
                    {parties.map((p) => <option key={p.party_id} value={p.name}>{p.gstin ?? 'Unregistered'}</option>)}
                  </datalist>
                  <button type="button" className="link" onClick={() => setAddingCustomer(true)}>+ New customer</button>
                </span>
              )}
            </div>
            {err('partyId')}
            <textarea rows={4} value={draft.billToText} onChange={(e) => update({ billToText: e.target.value })} aria-label="Billed to" />
            {err('billToText')}
          </div>
          <div>
            <div className="party-head"><b>Details of Consignee / Shipped to:</b></div>
            <textarea rows={4} value={draft.shipToText} placeholder="Leave empty if the same as Billed to"
              onChange={(e) => update({ shipToText: e.target.value })} aria-label="Shipped to" />
          </div>
        </div>

        {!readOnly && (
          <div className="options">
            <span>Tax:</span>
            <label><input type="radio" checked={draft.taxMode === 'GST'} onChange={() => update({ taxMode: 'GST' })} /> CGST + SGST (same state)</label>
            <label><input type="radio" checked={draft.taxMode === 'IGST'} onChange={() => update({ taxMode: 'IGST' })} /> IGST (other state)</label>
            <label className="spaced"><input type="checkbox" checked={discount} onChange={(e) => update({ showDiscount: e.target.checked })} /> Disc% column</label>
          </div>
        )}

        <table className="items">
          <thead>
            <tr>
              <th className="sno">S.No.</th><th className="desc">Description</th><th className="hsn">HSN Code</th><th className="qty">Qty</th>
              <th className="num">Rate</th><th className="num">Amount</th>{discount && <th className="disc">Disc%</th>}<th className="num">Gross Amt.</th>
              <th className="gst">{draft.taxMode === 'IGST' ? 'IGST' : 'GST'}</th><th className="num">{draft.taxMode === 'IGST' ? 'IGST' : 'GST'} Amt.</th>
              <th className="num">Total Amount</th>{!readOnly && <th className="del" aria-label="Remove" />}
            </tr>
          </thead>
          <tbody>
            {draft.lines.filter((l) => !readOnly || !isBlank(l)).map((l, i) => {
              const state = calc.lines.get(l.key);
              const v = state?.ok && t ? t.lines[state.index] : undefined;
              const rowErr = errors[`line:${l.key}:row`] ?? (state && !state.ok && !isBlank(l) && Object.keys(errors).length ? state.message : undefined);
              const cellErr = (f: string) => (errors[`line:${l.key}:${f}`] ? 'invalid' : '');
              return (
                <tr key={l.key} className={rowErr ? 'row-invalid' : ''}>
                  <td className="sno">{isBlank(l) ? '' : i + 1}</td>
                  <td className="desc">
                    <textarea rows={1} value={l.description} maxLength={2000} className={cellErr('description')}
                      onChange={(e) => updateLine(l.key, { description: e.target.value })}
                      onInput={(e) => autoGrow(e.currentTarget)} ref={(el) => { if (el) autoGrow(el); }} aria-label={`Line ${i + 1} description`} />
                    {!readOnly && <ItemSuggestions text={l.description} chosen={l.itemId !== null} items={items}
                      onPick={(name) => updateLine(l.key, { description: name })} />}
                    {rowErr && <span className="field-error">{rowErr}</span>}
                    {errors[`line:${l.key}:description`] && <span className="field-error">{errors[`line:${l.key}:description`]}</span>}
                    {errors[`line:${l.key}:hsnSac`] && <span className="field-error">{errors[`line:${l.key}:hsnSac`]}</span>}
                  </td>
                  <td className="hsn"><input value={l.hsnSac} inputMode="numeric" maxLength={8} className={cellErr('hsnSac')} onChange={(e) => updateLine(l.key, { hsnSac: e.target.value.replace(/\D/g, '') })} aria-label={`Line ${i + 1} HSN`} /></td>
                  <td className="qty"><input value={l.quantity} inputMode="decimal" className={cellErr('quantity')} onChange={(e) => updateLine(l.key, { quantity: e.target.value })} aria-label={`Line ${i + 1} quantity`} /></td>
                  <td className="num"><input value={l.rate} inputMode="decimal" className={cellErr('rate')} onChange={(e) => updateLine(l.key, { rate: e.target.value })} aria-label={`Line ${i + 1} rate`} /></td>
                  <td className="num calc">{v ? formatINR(v.amountPaise) : ''}</td>
                  {discount && <td className="disc"><input value={l.discountPct} inputMode="decimal" onChange={(e) => updateLine(l.key, { discountPct: e.target.value })} aria-label={`Line ${i + 1} discount`} /></td>}
                  <td className="num calc">{v ? formatINR(v.grossPaise) : ''}</td>
                  <td className="gst">
                    <select value={l.gstRate} onChange={(e) => updateLine(l.key, { gstRate: Number(e.target.value) })} aria-label={`Line ${i + 1} GST rate`}>
                      {ALLOWED_GST_RATES.map((r) => <option key={r} value={r}>{r}%</option>)}
                    </select>
                  </td>
                  <td className="num calc">{v ? formatINR(v.gstPaise) : ''}</td>
                  <td className="num calc">{v ? formatINR(v.totalPaise) : ''}</td>
                  {!readOnly && <td className="del"><button type="button" className="icon" title="Remove line" onClick={() => removeLine(l.key)}>×</button></td>}
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={5} className="right bold">TOTAL (in Rupees)</td>
              <td className="num bold">{t ? formatINR(t.amountPaise) : ''}</td>
              {discount && <td />}
              <td className="num bold">{t ? formatINR(t.taxablePaise) : ''}</td>
              <td />
              <td className="num bold">{t ? formatINR(t.gstPaise) : ''}</td>
              <td className="num bold">{t ? formatINR(t.grandTotalPaise) : ''}</td>
              {!readOnly && <td />}
            </tr>
          </tfoot>
        </table>
        {err('lines')}

        <div className="footer">
          <div className="words">
            <b>Amount (in words):</b> {t ? amountInWords(t.roundedTotalPaise) : '—'}
            <BankBlock
              firm={firm}
              readOnly={readOnly}
              value={draft.bankAccountId}
              onChange={(id) => update({ bankAccountId: id })}
              issued={start.kind === 'view' ? start.doc : null}
            />
            {err('bankAccountId')}
          </div>
          <table className="summary">
            <tbody>
              <SummaryRow label="Total Amt Before Tax" paise={t?.taxablePaise} />
              <SummaryRow label="IGST Amount" paise={t?.igstPaise} />
              <SummaryRow label="CGST Amount" paise={t?.cgstPaise} />
              <SummaryRow label="SGST Amount" paise={t?.sgstPaise} />
              <SummaryRow label="Grand Total" paise={t?.grandTotalPaise} />
              <SummaryRow label="Round-Off" paise={t?.roundedTotalPaise} strong />
            </tbody>
          </table>
        </div>
      </fieldset>

      {addingCustomer && (
        <NewCustomerDialog
          backend={backend}
          homeStateCode={firm.state_code}
          onCancel={() => setAddingCustomer(false)}
          onCreated={async (p) => {
            setAddingCustomer(false);
            await onPartiesChanged();
            setCustomerText(p.name);
            update({ partyId: p.party_id, billToText: billToFor(p), shipToText: shipToFor(p), taxMode: taxModeFor(firm, p) });
          }}
        />
      )}
    </div>
  );
}

/**
 * The bank details printed under the amount in words. While editing, a firm with several
 * accounts gets a dropdown; an opened invoice shows the account it was issued with.
 */
function BankBlock({ firm, readOnly, value, onChange, issued }: {
  firm: Firm;
  readOnly: boolean;
  value: number | null;
  onChange: (id: number) => void;
  issued: DocDetail | null;
}) {
  const chosen = firm.bank_accounts.find((a) => a.bank_account_id === value);
  const shown = issued
    ? { bank: issued.bankName, no: issued.bankAccountNo, ifsc: issued.bankIfsc }
    : chosen
      ? { bank: chosen.bank_name, no: chosen.account_no, ifsc: chosen.ifsc }
      : null;
  return (
    <div className="bank">
      {!readOnly && firm.bank_accounts.length > 1 && (
        <label className="bank-pick">
          Bank account{' '}
          <select value={value ?? ''} onChange={(e) => onChange(Number(e.target.value))}>
            {firm.bank_accounts.map((a) => (
              <option key={a.bank_account_id} value={a.bank_account_id}>
                {a.label} (…{a.account_no.slice(-4)}){a.is_default ? ' — default' : ''}
              </option>
            ))}
          </select>
        </label>
      )}
      {shown?.bank && <div>Bank: {shown.bank}</div>}
      {shown?.no && <div>A/C No.: {shown.no}</div>}
      {shown?.ifsc && <div>IFSC: {shown.ifsc}</div>}
      {!shown && !readOnly && <div className="hint">No bank account set up for this firm.</div>}
    </div>
  );
}

/** A date picker while editing; dd.mm.yyyy text (as printed) once saved. */
function DateField({ value, readOnly, onChange }: { value: string; readOnly: boolean; onChange: (v: string) => void }) {
  if (readOnly) return <span className="value">{ddmmyyyy(value)}</span>;
  return <input type="date" value={value} onChange={(e) => onChange(e.target.value)} />;
}

function SummaryRow({ label, paise, strong }: { label: string; paise: number | undefined; strong?: boolean }) {
  return (
    <tr className={strong ? 'strong' : ''}>
      <th>{label}</th>
      <td>₹ {paise === undefined ? '0.00' : formatINR(paise)}</td>
    </tr>
  );
}

/** Saved items whose name contains what was typed; picking one fills HSN, rate and GST. */
function ItemSuggestions({ text, chosen, items, onPick }: { text: string; chosen: boolean; items: Item[]; onPick: (name: string) => void }) {
  const q = text.trim().toLowerCase();
  if (chosen || q.length < 2) return null;
  const hits = items.filter((i) => i.name.toLowerCase().includes(q) && i.name.toLowerCase() !== q).slice(0, 5);
  if (!hits.length) return null;
  return (
    <ul className="suggestions" role="listbox">
      {hits.map((i) => (
        <li key={i.item_id}>
          <button type="button" onClick={() => onPick(i.name)}>
            {i.name} <small>HSN {i.hsn_sac} · ₹ {i.default_rate ?? '—'} · {i.gst_rate}%</small>
          </button>
        </li>
      ))}
    </ul>
  );
}

function autoGrow(el: HTMLTextAreaElement) {
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight}px`;
}
