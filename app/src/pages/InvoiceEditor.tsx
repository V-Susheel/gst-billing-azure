import { useEffect, useMemo, useState } from 'react';
import { ALLOWED_GST_RATES, formatINR } from '@shared/money';
import { amountInWords } from '@shared/words';
import { TITLES, ddmmyyyy } from '@shared/invoice';
import type { DocType } from '@shared/invoice';
import { fiscalYearOf } from '@shared/validation';
import { ApiError } from '../backend/live';
import { saveFile } from '../download';
import {
  applyItem, billToFor, defaultBankId, draftFrom, emptyLine, isBlank, liveTotals, newDraft, shipToFor, taxModeFor, todayIso,
  toDocumentInput, type Draft, type DraftLine, type FieldErrors,
} from '../draft';
import { NewCustomerDialog } from '../components/NewCustomerDialog';
import { CancelDialog } from '../components/CancelDialog';
import { History } from '../components/History';
import { PaymentDialog } from '../components/PaymentDialog';
import { PartyPicker, sameName } from '../components/PartyPicker';
import { STATUS_LABEL, paymentStatus } from '@shared/ledger-rules';
import type { Backend, DocDetail, FileFormat, Firm, Item, Party } from '../types';

export type EditorStart =
  | { kind: 'new' }
  | { kind: 'view'; doc: DocDetail }
  | { kind: 'copy'; doc: DocDetail }
  | { kind: 'convert'; doc: DocDetail; to: DocType };

interface Props {
  backend: Backend;
  firm: Firm;
  parties: Party[];
  items: Item[];
  start: EditorStart;
  onPartiesChanged: () => Promise<void>;
  onNew: () => void;
  onCopy: (doc: DocDetail) => void;
  onConvert: (doc: DocDetail, to: DocType) => void;
}

const DOC_TYPES: DocType[] = ['INV', 'QUO', 'PRO'];
/** Which documents can be made from which; the API checks the same rule. */
const CONVERT_TO: Record<DocType, DocType[]> = { QUO: ['PRO', 'INV'], PRO: ['INV'], INV: [] };

/** A new document started from an earlier one: today's date, no PO/DC, same items and bank. */
function draftCopy(doc: DocDetail, firm: Firm, docType: DocType = doc.docType): Draft {
  const d = draftFrom(doc);
  d.docType = docType;
  d.docDate = todayIso();
  d.poNumber = d.poDate = d.dcNumber = d.dcDate = '';
  d.lines.push(emptyLine());
  if (!firm.bank_accounts.some((a) => a.bank_account_id === d.bankAccountId)) d.bankAccountId = defaultBankId(firm);
  return d;
}

/**
 * The invoice editor, laid out like the Excel sheet: letterhead, details, item grid, totals.
 * Modes: compose (new, copy, convert), view (a saved document, read-only) and edit (changing it).
 */
export function InvoiceEditor({ backend, firm, parties, items, start, onPartiesChanged, onNew, onCopy, onConvert }: Props) {
  const [doc, setDoc] = useState<DocDetail | null>(start.kind === 'view' ? start.doc : null);
  const [mode, setMode] = useState<'compose' | 'view' | 'edit'>(start.kind === 'view' ? 'view' : 'compose');
  const [draft, setDraft] = useState<Draft>(() => {
    if (start.kind === 'new') return newDraft('INV', firm);
    if (start.kind === 'view') return draftFrom(start.doc);
    if (start.kind === 'convert') return { ...draftCopy(start.doc, firm, start.to), sourceDocumentId: start.doc.documentId };
    return draftCopy(start.doc, firm);
  });
  const [changeReason, setChangeReason] = useState('');
  const [attempted, setAttempted] = useState(false); // show field errors only after the first Save
  const [serverErrors, setServerErrors] = useState<FieldErrors>({});
  const [message, setMessage] = useState<{ kind: 'ok' | 'error' | 'invalid'; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [addingCustomer, setAddingCustomer] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [paying, setPaying] = useState(false);
  const [customerText, setCustomerText] = useState(() =>
    start.kind === 'new' ? '' : (parties.find((p) => p.party_id === start.doc.partyId)?.name ?? start.doc.partyName),
  );
  const readOnly = mode === 'view';
  const cancelled = doc?.status === 'CANCELLED';
  const { title, label } = TITLES[draft.docType];
  const calc = useMemo(() => liveTotals(draft), [draft]);
  // After a Save attempt, errors follow the typing: fixing a field clears its message at once.
  const errors = useMemo<FieldErrors>(() => {
    if (!attempted) return serverErrors;
    const r = toDocumentInput(draft, firm.firm_id);
    const found: FieldErrors = { ...serverErrors, ...('errors' in r ? r.errors : {}) };
    // An edited document keeps its number, and the number belongs to one financial year.
    if (mode === 'edit' && doc && draft.docDate && fiscalYearOf(draft.docDate) !== fiscalYearOf(doc.docDate)) {
      found.docDate ??= `Keep the date within FY ${fiscalYearOf(doc.docDate)}`;
    }
    return found;
  }, [attempted, draft, firm.firm_id, serverErrors, mode, doc]);

  // Warn before leaving with unsaved changes.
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
    const party = parties.find((p) => sameName(p.name, name));
    if (!party) {
      update({ partyId: null });
      return;
    }
    update({ partyId: party.party_id, billToText: billToFor(party), shipToText: shipToFor(party), taxMode: taxModeFor(firm, party) });
  };

  /** Shows a saved document read-only, freshly loaded. */
  async function showSaved(documentId: number, text: string) {
    const fresh = await backend.getDocument(documentId);
    setDoc(fresh);
    setDraft(draftFrom(fresh));
    setMode('view');
    setDirty(false);
    setAttempted(false);
    setChangeReason('');
    setMessage({ kind: 'ok', text });
  }

  async function save() {
    setMessage(null);
    setAttempted(true);
    const result = toDocumentInput(draft, firm.firm_id);
    if ('errors' in result || Object.keys(errors).length) {
      setMessage({ kind: 'invalid', text: 'Please check the fields marked in red.' });
      return;
    }
    setBusy('save');
    try {
      if (mode === 'edit' && doc) {
        const r = await backend.updateDocument(doc.documentId, result.input, doc.revision, changeReason.trim() || null);
        await showSaved(doc.documentId, `Changes saved to ${doc.docNo} (version ${r.revision}). The earlier version is kept in the history.`);
      } else {
        const s = await backend.createDocument(result.input);
        await showSaved(s.documentId, `Saved ${s.docNo} for ₹ ${formatINR(Math.round(s.roundedTotal * 100))}.`);
      }
    } catch (err) {
      if (err instanceof ApiError && err.fields.length) {
        setServerErrors(Object.fromEntries(err.fields.map((f) => [f.path, f.message])));
      }
      setMessage({ kind: 'error', text: err instanceof Error ? err.message : 'Could not save. Please try again.' });
    } finally {
      setBusy(null);
    }
  }

  function startEdit() {
    if (!doc) return;
    const d = draftFrom(doc);
    d.lines.push(emptyLine());
    setDraft(d);
    setMode('edit');
    setMessage(null);
  }

  function discardEdit() {
    if (!doc) return;
    if (dirty && !window.confirm('Discard your changes?')) return;
    setDraft(draftFrom(doc));
    setCustomerText(parties.find((p) => p.party_id === doc.partyId)?.name ?? doc.partyName);
    setMode('view');
    setDirty(false);
    setAttempted(false);
    setServerErrors({});
    setMessage(null);
  }

  async function confirmCancel(reason: string) {
    if (!doc) return;
    await backend.cancelDocument(doc.documentId, reason, doc.revision);
    setCancelling(false);
    await showSaved(doc.documentId, `${doc.docNo} is cancelled. Its number stays used and its files are marked CANCELLED.`);
  }

  async function download(format: FileFormat) {
    if (!doc) return;
    setBusy(format);
    try {
      const file = await backend.downloadFile(doc, format);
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
  // A saved document shows the letterhead it was issued with; a new one, the firm's current details.
  const head = doc ? doc.letterhead : { legalName: firm.legal_name, address: firm.address, phone: firm.phone, gstin: firm.gstin };
  const addressLines = head.address.split(/\r?\n/).filter((s) => s.trim());
  const source = start.kind === 'convert' ? start.doc : null;

  return (
    <div className="editor">
      <div className="toolbar">
        {mode !== 'view' && (
          <button className="primary" onClick={save} disabled={busy !== null}>
            {busy === 'save' ? 'Saving…' : mode === 'edit' ? 'Save changes' : `Save ${label.toLowerCase()}`}
          </button>
        )}
        {mode === 'edit' && <button onClick={discardEdit} disabled={busy !== null}>Discard changes</button>}
        {mode === 'view' && doc && (
          <>
            <button className="primary" onClick={() => download('pdf')} disabled={busy !== null}>
              {busy === 'pdf' ? 'Preparing PDF…' : 'Download PDF'}
            </button>
            <button onClick={() => download('xlsx')} disabled={busy !== null}>
              {busy === 'xlsx' ? 'Preparing Excel…' : 'Download Excel'}
            </button>
            {!cancelled && <button onClick={startEdit} disabled={busy !== null}>Edit</button>}
            {!cancelled && CONVERT_TO[doc.docType].map((to) => (
              <button key={to} onClick={() => onConvert(doc, to)} disabled={busy !== null}>
                Make {TITLES[to].label.toLowerCase()}
              </button>
            ))}
            <button onClick={() => onCopy(doc)} disabled={busy !== null}>Copy as new</button>
            {!cancelled && <button className="danger" onClick={() => setCancelling(true)} disabled={busy !== null}>Cancel {TITLES[doc.docType].label.toLowerCase()}</button>}
            <button onClick={onNew}>New invoice</button>
          </>
        )}
        {message && !(message.kind === 'invalid' && !Object.keys(errors).length) && (
          <span className={`message ${message.kind === 'ok' ? 'ok' : 'error'}`} role="status">{message.text}</span>
        )}
      </div>

      {cancelled && doc && (
        <div className="notice cancelled">
          <b>Cancelled</b> on {ddmmyyyy(doc.cancelledAt.slice(0, 10))}{doc.cancelledBy ? ` by ${doc.cancelledBy}` : ''}: {doc.cancelReason}
        </div>
      )}
      {mode === 'edit' && doc && (
        <div className="notice editing">
          Editing {doc.docNo}. The number stays the same; the current version is kept in the history when you save.
          <label>Reason for the change (optional)
            <input value={changeReason} maxLength={300} onChange={(e) => setChangeReason(e.target.value)} placeholder="e.g. customer asked to correct the quantity" />
          </label>
        </div>
      )}
      {source && mode === 'compose' && (
        <div className="notice">
          Making {draft.docType === 'INV' ? 'an invoice' : `a ${TITLES[draft.docType].label.toLowerCase()}`} from {source.docNo}.
          It gets its own number when saved and stays linked to {source.docNo}.
        </div>
      )}
      {mode === 'view' && doc && (doc.sourceDocNo || doc.convertedTo) && (
        <div className="notice">
          {doc.sourceDocNo && <>Made from {doc.sourceDocNo}. </>}
          {doc.convertedTo && <>Converted to {doc.convertedTo}.</>}
        </div>
      )}
      {mode === 'view' && doc && doc.amountSettled !== null && !cancelled && (
        <PaymentBar doc={doc} onRecord={() => setPaying(true)} />
      )}
      {mode === 'view' && doc && doc.revision > 1 && <History backend={backend} doc={doc} />}

      <fieldset className="sheet" disabled={readOnly}>
        {/* Letterhead, as on the printed invoice */}
        <div className="letterhead">
          <div className="firm-name">{head.legalName.toUpperCase()}</div>
          {addressLines.map((l) => <div key={l}>{l}</div>)}
          {head.phone && <div className="serif bold">MOBILE NO. {head.phone}</div>}
          <div className="bold">GSTIN NO. {head.gstin}</div>
        </div>
        <div className="doc-title">
          {mode !== 'compose' ? (
            `${title}${cancelled ? ' (CANCELLED)' : ''}`
          ) : (
            <select aria-label="Document type" value={draft.docType} onChange={(e) => update({ docType: e.target.value as DocType })}>
              {DOC_TYPES.map((d) => <option key={d} value={d}>{TITLES[d].title}</option>)}
            </select>
          )}
        </div>

        <div className="meta">
          <label>{label} No.<span className="value">{doc ? doc.docNumber : <em>given on save</em>}</span></label>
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
                  <PartyPicker
                    parties={parties}
                    value={customerText}
                    onChange={pickCustomer}
                    onPick={(p) => pickCustomer(p.name)}
                    prefer="CUSTOMER"
                    onAddNew={() => setAddingCustomer(true)}
                    placeholder="Type a customer name…"
                    ariaLabel="Customer"
                    invalid={Boolean(errors.partyId)}
                  />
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
            <textarea rows={4} value={draft.shipToText} placeholder={readOnly ? '' : 'Leave empty if the same as Billed to'}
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
              issued={mode === 'view' ? doc : null}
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

      {paying && doc && (
        <PaymentDialog backend={backend} firm={firm} parties={parties} direction="RECEIVED" partyId={doc.partyId} focusId={doc.documentId}
          onCancel={() => setPaying(false)}
          onDone={async (text) => { setPaying(false); await showSaved(doc.documentId, text); }} />
      )}
      {cancelling && doc && (
        <CancelDialog docNo={doc.docNo} label={TITLES[doc.docType].label} onCancel={() => setCancelling(false)} onConfirm={confirmCancel} />
      )}

      {addingCustomer && (
        <NewCustomerDialog
          backend={backend}
          homeStateCode={firm.state_code}
          initialName={parties.some((p) => sameName(p.name, customerText)) ? '' : customerText.trim()}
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

/** "Partly paid: ₹ 15,000 of ₹ 25,223 received — ₹ 10,223 due" with a Record payment button. */
function PaymentBar({ doc, onRecord }: { doc: DocDetail; onRecord: () => void }) {
  const total = Math.round(doc.lines.length ? docTotal(doc) : 0);
  const settled = Math.round((doc.amountSettled ?? 0) * 100);
  const status = paymentStatus(total, settled);
  return (
    <div className="pay-status">
      <span className={`badge ${status}`}>{STATUS_LABEL[status]}</span>
      {status !== 'PENDING' && <span>₹ {formatINR(settled)} of ₹ {formatINR(total)} received</span>}
      {status !== 'PAID' && <b>₹ {formatINR(total - settled)} due</b>}
      {status !== 'PAID' && <button onClick={onRecord}>Record payment</button>}
    </div>
  );
}

/** The invoice's rounded total in paise, from its lines (same maths as the API). */
function docTotal(doc: DocDetail): number {
  return liveTotals(draftFrom(doc)).totals?.roundedTotalPaise ?? 0;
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
