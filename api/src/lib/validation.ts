import { z } from 'zod';
import { isStateCode } from './states';
import { ALLOWED_GST_RATES } from './money';

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)), 'Not a real date');

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

export const lineSchema = z.object({
  description: z.string().trim().min(1, 'Description is required').max(2000),
  hsnSac: z
    .string()
    .trim()
    .regex(/^(\d{4}|\d{6}|\d{8})?$/, 'HSN/SAC must be 4, 6 or 8 digits, or left blank')
    .optional()
    .nullable()
    .transform((v) => (v ? v : null)),
  quantity: z.string().trim().min(1, 'Quantity is required'),
  unit: z.string().trim().max(10).default('NOS'),
  rate: z.string().trim().min(1, 'Rate is required'),
  discountPct: z.string().trim().optional().nullable(),
  gstRate: z.number().refine((r) => (ALLOWED_GST_RATES as readonly number[]).includes(r), 'Not a GST slab'),
  itemId: z.number().int().positive().optional().nullable(),
});

export const documentSchema = z.object({
  firmId: z.number().int().positive(),
  partyId: z.number().int().positive(),
  docType: z.enum(['QUO', 'PRO', 'INV']),
  docDate: isoDate,
  taxMode: z.enum(['GST', 'IGST']),
  showDiscount: z.boolean(),
  billToText: optionalText(1000),
  shipToText: optionalText(1000),
  poNumber: optionalText(50),
  poDate: isoDate.optional().nullable(),
  dcNumber: optionalText(50),
  dcDate: isoDate.optional().nullable(),
  notes: optionalText(1000),
  sourceDocumentId: z.number().int().positive().optional().nullable(),
  /** The firm's bank account to print; empty means the firm's default account. */
  bankAccountId: z.number().int().positive().optional().nullable(),
  lines: z.array(lineSchema).min(1, 'Add at least one item').max(60, 'Too many lines for one invoice'),
});

export type DocumentInput = z.infer<typeof documentSchema>;

/** PUT /documents/{id}: the whole document again, plus the revision it was opened at. */
export const documentEditSchema = documentSchema.extend({
  expectedRevision: z.number().int().positive(),
  changeReason: optionalText(300),
});

export const cancelSchema = z.object({
  reason: z.string().trim().min(3, 'Give a short reason for cancelling').max(300),
  expectedRevision: z.number().int().positive(),
});

/** GSTIN: 2-digit state code, PAN (5 letters, 4 digits, 1 letter), entity number, 'Z', check character. */
export const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export const partySchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required').max(200),
    gstin: z
      .string()
      .trim()
      .toUpperCase()
      .regex(new RegExp(`^(${GSTIN_PATTERN.source.slice(1, -1)})?$`), 'GSTIN should look like 36ABCDE1234F1Z5, or be left blank')
      .optional()
      .nullable()
      .transform((v) => (v ? v : null)),
    stateCode: z
      .string()
      .trim()
      .refine(isStateCode, 'Choose a state from the list')
      .optional()
      .nullable(),
    billingAddress: optionalText(500),
    shippingAddress: optionalText(500),
    phone: optionalText(20),
  })
  .transform((p, ctx) => {
    // The state comes from the GSTIN when there is one; unregistered customers need it given.
    const stateCode = p.gstin ? p.gstin.slice(0, 2) : (p.stateCode ?? null);
    if (!stateCode) {
      ctx.addIssue({ code: 'custom', path: ['stateCode'], message: 'Choose the state when there is no GSTIN' });
      return z.NEVER;
    }
    return { ...p, stateCode };
  });

export type PartyInput = z.infer<typeof partySchema>;

export const searchSchema = z.object({
  firmId: z.coerce.number().int().positive(),
  fiscalYear: z
    .string()
    .regex(/^\d{4}-\d{2}$/)
    .optional(),
  docType: z.enum(['QUO', 'PRO', 'INV']).optional(),
  q: z.string().trim().max(100).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});

/** ?format= on the download route; Excel when left out. */
export const fileQuerySchema = z.object({
  format: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.enum(['xlsx', 'pdf'], { error: 'format must be xlsx or pdf' }))
    .default('xlsx'),
});

/** Indian financial year (April to March): 2026-12-16 -> "2026-27", 2027-02-01 -> "2026-27". */
export function fiscalYearOf(isoDateString: string): string {
  const [y, m] = isoDateString.split('-').map(Number) as [number, number];
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}
