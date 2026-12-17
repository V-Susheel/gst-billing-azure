/**
 * Amount in words with Indian numbering (thousand, lakh, crore),
 * replacing the `rup()` VBA function from the old Excel invoices.
 *
 *   amountInWords(2469700) -> "Rupees Twenty Four Thousand Six Hundred Ninety Seven Only"
 */

const ONES = [
  '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
  'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function twoDigits(n: number): string {
  if (n < 20) return ONES[n] ?? '';
  const t = TENS[Math.floor(n / 10)] ?? '';
  const o = n % 10;
  return o ? `${t} ${ONES[o]}` : t;
}

function threeDigits(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  const parts: string[] = [];
  if (h) parts.push(`${ONES[h]} Hundred`);
  if (r) parts.push(twoDigits(r));
  return parts.join(' ');
}

/** Whole rupees in words, e.g. 12345678 -> "One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight". */
export function rupeesInWords(rupees: number): string {
  if (!Number.isSafeInteger(rupees) || rupees < 0) throw new RangeError('rupees must be a non-negative integer');
  if (rupees === 0) return 'Zero';

  const crore = Math.floor(rupees / 10_000_000);
  let rest = rupees % 10_000_000;
  const lakh = Math.floor(rest / 100_000);
  rest %= 100_000;
  const thousand = Math.floor(rest / 1000);
  const hundreds = rest % 1000;

  const parts: string[] = [];
  // Above 99 crore, the crore part itself is spelled with lakh/thousand words.
  if (crore) parts.push(`${crore > 999 ? rupeesInWords(crore) : threeDigits(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (hundreds) parts.push(threeDigits(hundreds));
  return parts.join(' ');
}

/** For the invoice: takes paise, includes paise only if there are any. */
export function amountInWords(paise: number): string {
  if (!Number.isSafeInteger(paise) || paise < 0) throw new RangeError('paise must be a non-negative integer');
  const rupees = Math.floor(paise / 100);
  const p = paise % 100;
  const words = `Rupees ${rupeesInWords(rupees)}`;
  return p ? `${words} and ${twoDigits(p)} Paise Only` : `${words} Only`;
}
