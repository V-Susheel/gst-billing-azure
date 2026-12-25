import { describe, expect, it } from 'vitest';
import { rankParties, sameName } from './PartyPicker';
import type { Party } from '../types';

const p = (party_id: number, name: string, is_customer: boolean, is_supplier: boolean, gstin: string | null = null): Party => ({
  party_id, name, gstin, state_code: '36', billing_address: null, shipping_address: null, phone: null, is_customer, is_supplier,
});
const parties = [
  p(1, 'ANGRAU', true, false), p(2, 'Hacop Pumps', false, true, '36HHHHH1111H1Z5'), p(3, 'Example Pharma Pvt Ltd', true, false),
  p(4, 'Test Components Suppliers', false, true), p(5, 'Sample Labs LLP', true, true),
];

describe('party picker', () => {
  it('lists customers first for invoices and payments received', () => {
    expect(rankParties(parties, '', 'CUSTOMER').map((x) => x.name)).toEqual([
      'ANGRAU', 'Example Pharma Pvt Ltd', 'Sample Labs LLP', 'Hacop Pumps', 'Test Components Suppliers',
    ]);
  });

  it('lists suppliers first for purchases and payments made', () => {
    expect(rankParties(parties, '', 'SUPPLIER').map((x) => x.name).slice(0, 3)).toEqual(['Hacop Pumps', 'Sample Labs LLP', 'Test Components Suppliers']);
  });

  it('finds names containing what was typed, and by GSTIN', () => {
    expect(rankParties(parties, 'pump', 'SUPPLIER').map((x) => x.name)).toEqual(['Hacop Pumps']);
    expect(rankParties(parties, '36hhh', 'CUSTOMER').map((x) => x.name)).toEqual(['Hacop Pumps']);
    expect(rankParties(parties, 'test  comp', 'SUPPLIER').map((x) => x.name)).toEqual(['Test Components Suppliers']);
  });

  it('matches a typed name ignoring case, spaces and a final full stop, but not extra words', () => {
    expect(sameName('Hacop Pumps', ' hacop  pumps. ')).toBe(true);
    expect(sameName('Hacop Pumps', 'Hacop Pumps LTD')).toBe(false);
    expect(sameName('', '')).toBe(false);
  });
});
