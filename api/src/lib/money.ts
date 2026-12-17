/**
 * GST invoice arithmetic, done in integer paise so totals never drift
 * (0.1 + 0.2 problems). Mirrors the business's Excel template:
 *
 *   Amount     = Qty x Rate
 *   Gross Amt. = Amount - Disc%            (only when the Disc% column is shown)
 *   GST Amt.   = Gross x GST rate
 *   Total      = Gross + GST
 *   CGST/SGST  = total GST split in half   (tax mode GST)
 *   IGST       = total GST                 (tax mode IGST)
 *   Round-Off  = grand total rounded to the nearest rupee
 */

export type TaxMode = 'GST' | 'IGST';

export interface LineInput {
  description: string;
  hsnSac?: string | null;
  quantity: string; // decimal string, up to 3 places, e.g. "2.5"
  rate: string; // rupees, up to 2 places, e.g. "3850" or "1,200.50"
  discountPct?: string | null; // e.g. "5" or "2.5"; ignored when discounts are hidden
  gstRate: number; // whole or quarter percent, e.g. 18
}

export interface LineResult {
  lineNo: number;
  amountPaise: number;
  discountPct: number;
  grossPaise: number;
  gstRate: number;
  gstPaise: number;
  totalPaise: number;
}

export interface DocumentTotals {
  lines: LineResult[];
  amountPaise: number; // sum of Qty x Rate
  taxablePaise: number; // "Total Amt Before Tax"
  gstPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  grandTotalPaise: number;
  roundedTotalPaise: number; // "Round-Off" line on the invoice, i.e. amount payable
  roundOffPaise: number; // roundedTotal - grandTotal, between -50 and +50
}

export const ALLOWED_GST_RATES = [0, 0.25, 3, 5, 12, 18, 28, 40] as const;

/** Parses "1,234.5" into an integer number of 1/10^scale units without floating point. */
export function parseFixed(value: string, scale: number, field: string): number {
  const cleaned = value.replace(/,/g, '').trim();
  if (!/^\d+(\.\d+)?$/.test(cleaned)) {
    throw new RangeError(`${field}: "${value}" is not a positive number`);
  }
  const [whole, frac = ''] = cleaned.split('.');
  if (frac.length > scale) {
    throw new RangeError(`${field}: at most ${scale} decimal places allowed`);
  }
  const n = Number(whole) * 10 ** scale + Number(frac.padEnd(scale, '0') || '0');
  if (!Number.isSafeInteger(n)) throw new RangeError(`${field}: value too large`);
  return n;
}

/** Round half away from zero (what Excel's ROUND does for positive numbers). */
function roundDiv(numerator: number, denominator: number): number {
  const q = numerator / denominator;
  return q >= 0 ? Math.floor(q + 0.5) : -Math.floor(-q + 0.5);
}

export function calculateDocument(
  inputs: LineInput[],
  options: { taxMode: TaxMode; showDiscount: boolean },
): DocumentTotals {
  if (inputs.length === 0) throw new RangeError('An invoice needs at least one line');

  const lines = inputs.map((line, i): LineResult => {
    const label = `line ${i + 1}`;
    if (!ALLOWED_GST_RATES.includes(line.gstRate as (typeof ALLOWED_GST_RATES)[number])) {
      throw new RangeError(`${label}: GST rate ${line.gstRate}% is not a valid GST slab`);
    }
    const qtyMilli = parseFixed(line.quantity, 3, `${label} quantity`);
    if (qtyMilli === 0) throw new RangeError(`${label}: quantity must be more than 0`);
    const ratePaise = parseFixed(line.rate, 2, `${label} rate`);

    // Discount in basis points (1% = 100 bp) to keep integers.
    const discBp =
      options.showDiscount && line.discountPct ? parseFixed(line.discountPct, 2, `${label} discount`) : 0;
    if (discBp > 10000) throw new RangeError(`${label}: discount cannot exceed 100%`);

    const amountPaise = roundDiv(qtyMilli * ratePaise, 1000);
    const grossPaise = amountPaise - roundDiv(amountPaise * discBp, 10000);
    const gstBp = Math.round(line.gstRate * 100);
    const gstPaise = roundDiv(grossPaise * gstBp, 10000);

    return {
      lineNo: i + 1,
      amountPaise,
      discountPct: discBp / 100,
      grossPaise,
      gstRate: line.gstRate,
      gstPaise,
      totalPaise: grossPaise + gstPaise,
    };
  });

  const sum = (pick: (l: LineResult) => number) => lines.reduce((s, l) => s + pick(l), 0);
  const amountPaise = sum((l) => l.amountPaise);
  const taxablePaise = sum((l) => l.grossPaise);
  const gstPaise = sum((l) => l.gstPaise);

  // CGST gets the extra paisa when the total GST is odd, so CGST + SGST == GST exactly.
  const cgstPaise = options.taxMode === 'GST' ? Math.ceil(gstPaise / 2) : 0;
  const sgstPaise = options.taxMode === 'GST' ? gstPaise - cgstPaise : 0;
  const igstPaise = options.taxMode === 'IGST' ? gstPaise : 0;

  const grandTotalPaise = taxablePaise + gstPaise;
  const roundedTotalPaise = roundDiv(grandTotalPaise, 100) * 100;

  return {
    lines,
    amountPaise,
    taxablePaise,
    gstPaise,
    cgstPaise,
    sgstPaise,
    igstPaise,
    grandTotalPaise,
    roundedTotalPaise,
    roundOffPaise: roundedTotalPaise - grandTotalPaise,
  };
}

/** 2469740 -> "24,697.40" (Indian digit grouping). */
export function formatINR(paise: number): string {
  const negative = paise < 0;
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100).toString();
  const p = (abs % 100).toString().padStart(2, '0');
  const last3 = rupees.slice(-3);
  const rest = rupees.slice(0, -3);
  const grouped = rest ? rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + last3 : last3;
  return `${negative ? '-' : ''}${grouped}.${p}`;
}
