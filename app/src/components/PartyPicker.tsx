import { useId, useMemo, useRef, useState } from 'react';
import type { Party } from '../types';

/** Same party name, ignoring case, extra spaces and a trailing full stop. */
export const sameName = (a: string, b: string) => {
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ').replace(/\.$/, '');
  return norm(a) !== '' && norm(a) === norm(b);
};

export type Role = 'CUSTOMER' | 'SUPPLIER';

const isCustomer = (p: Party) => p.is_customer !== false; // older rows without the flag are customers
const isSupplier = (p: Party) => p.is_supplier === true;
const roleLabel = (p: Party) => (isCustomer(p) && isSupplier(p) ? 'Customer & supplier' : isSupplier(p) ? 'Supplier' : 'Customer');

/**
 * Orders parties for a picker: the preferred role first, then names starting with what was
 * typed, then names (or GSTINs) containing it, alphabetically within each group.
 */
export function rankParties(parties: Party[], text: string, prefer: Role): Party[] {
  const q = text.trim().toLowerCase().replace(/\s+/g, ' ');
  const fits = (p: Party) => (prefer === 'SUPPLIER' ? isSupplier(p) : isCustomer(p));
  return parties
    .filter((p) => !q || p.name.toLowerCase().replace(/\s+/g, ' ').includes(q) || (p.gstin ?? '').toLowerCase().includes(q))
    .map((p) => ({ p, score: (fits(p) ? 0 : 2) + (q && p.name.toLowerCase().startsWith(q) ? 0 : 1) }))
    .sort((a, b) => a.score - b.score || a.p.name.localeCompare(b.p.name))
    .map((x) => x.p);
}

interface Props {
  parties: Party[];
  value: string;
  onChange: (text: string) => void;
  /** Called with the chosen party (also when the typed text matches one exactly). */
  onPick: (party: Party) => void;
  /** Whose names come first: customers for invoices and payments received, suppliers otherwise. */
  prefer: Role;
  /** Offers "+ Add … as new customer/supplier" with the typed name. */
  onAddNew?: (typed: string) => void;
  placeholder?: string;
  ariaLabel: string;
  autoFocus?: boolean;
  invalid?: boolean;
  disabled?: boolean;
}

/**
 * A searchable list of parties: click or type to filter, arrow keys and Enter to choose,
 * each name labelled Customer / Supplier with its GSTIN. Works the same in every browser
 * (the built-in suggestion list didn't).
 */
export function PartyPicker({ parties, value, onChange, onPick, prefer, onAddNew, placeholder, ariaLabel, autoFocus, invalid, disabled }: Props) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const matches = useMemo(() => rankParties(parties, value, prefer).slice(0, 50), [parties, value, prefer]);
  const exact = parties.find((p) => sameName(p.name, value));
  const showAdd = Boolean(onAddNew && value.trim() && !exact);
  const count = matches.length + (showAdd ? 1 : 0);
  const word = prefer === 'SUPPLIER' ? 'supplier' : 'customer';

  function choose(i: number) {
    if (i < matches.length) {
      const p = matches[i]!;
      onChange(p.name);
      onPick(p);
    } else if (showAdd) {
      onAddNew!(value.trim());
    }
    setOpen(false);
  }

  function type(text: string) {
    onChange(text);
    setOpen(true);
    setActive(0);
    const hit = parties.find((p) => sameName(p.name, text));
    if (hit) onPick(hit);
  }

  function key(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(a + 1, count - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === 'Enter' && open && count > 0) {
      e.preventDefault();
      choose(active);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  }

  return (
    <div className="picker">
      <input
        ref={inputRef}
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        autoComplete="off"
        autoFocus={autoFocus}
        disabled={disabled}
        className={invalid ? 'invalid' : ''}
        placeholder={placeholder ?? 'Type or pick a name…'}
        value={value}
        onChange={(e) => type(e.target.value)}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={key}
      />
      <button type="button" className="picker-toggle" tabIndex={-1} aria-label="Show all" disabled={disabled}
        onMouseDown={(e) => { e.preventDefault(); setOpen((o) => !o); inputRef.current?.focus(); }}>▾</button>
      {open && !disabled && (
        <ul className="picker-list" id={listId} role="listbox">
          {matches.map((p, i) => (
            <li key={p.party_id} role="option" aria-selected={i === active}
              className={i === active ? 'active' : ''}
              onMouseDown={(e) => { e.preventDefault(); choose(i); }}
              onMouseEnter={() => setActive(i)}>
              <span className="picker-name">{p.name}</span>
              <span className={`picker-role ${isSupplier(p) && !isCustomer(p) ? 'supplier' : ''}`}>{roleLabel(p)}</span>
              {p.gstin && <span className="picker-gstin">{p.gstin}</span>}
            </li>
          ))}
          {matches.length === 0 && !showAdd && <li className="picker-empty">No parties yet</li>}
          {showAdd && (
            <li role="option" aria-selected={active === matches.length} className={`picker-add ${active === matches.length ? 'active' : ''}`}
              onMouseDown={(e) => { e.preventDefault(); choose(matches.length); }}
              onMouseEnter={() => setActive(matches.length)}>
              + Add “{value.trim()}” as a new {word}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
