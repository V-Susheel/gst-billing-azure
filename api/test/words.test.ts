import { describe, expect, it } from 'vitest';
import { amountInWords, rupeesInWords } from '../src/lib/words';

describe('rupeesInWords (Indian numbering)', () => {
  it.each([
    [0, 'Zero'],
    [7, 'Seven'],
    [15, 'Fifteen'],
    [40, 'Forty'],
    [99, 'Ninety Nine'],
    [100, 'One Hundred'],
    [570, 'Five Hundred Seventy'],
    [13_570, 'Thirteen Thousand Five Hundred Seventy'],
    [24_697, 'Twenty Four Thousand Six Hundred Ninety Seven'],
    [1_00_000, 'One Lakh'],
    [2_05_010, 'Two Lakh Five Thousand Ten'],
    [99_99_999, 'Ninety Nine Lakh Ninety Nine Thousand Nine Hundred Ninety Nine'],
    [1_00_00_000, 'One Crore'],
    [12_34_56_789, 'Twelve Crore Thirty Four Lakh Fifty Six Thousand Seven Hundred Eighty Nine'],
  ])('%i -> %s', (n, words) => {
    expect(rupeesInWords(n)).toBe(words);
  });

  it('handles crore values above 999', () => {
    expect(rupeesInWords(1_000_00_00_000)).toBe('One Thousand Crore');
  });

  it('rejects negatives and fractions', () => {
    expect(() => rupeesInWords(-1)).toThrow();
    expect(() => rupeesInWords(1.5)).toThrow();
  });
});

describe('amountInWords (invoice line)', () => {
  it('matches the sample invoice', () => {
    expect(amountInWords(2_469_700)).toBe('Rupees Twenty Four Thousand Six Hundred Ninety Seven Only');
  });
  it('adds paise only when present', () => {
    expect(amountInWords(2_469_740)).toBe('Rupees Twenty Four Thousand Six Hundred Ninety Seven and Forty Paise Only');
  });
});
