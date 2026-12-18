import pdfmake from 'pdfmake';
import { buildInvoicePdf, PDF_FONTS, type InvoicePdf, type PdfMaker } from './pdf-layout';
import type { InvoiceSheetInput } from './invoice';

/**
 * Server side of the PDF download: pdfmake for Node, standard fonts only, and no
 * access to URLs or local files (an invoice never needs either, so nothing in an
 * invoice's text can make the API fetch or read anything).
 */
// The standard font names are the only "files" pdfmake may ask for; PDFKit has them built in.
const STANDARD_FONT_NAMES = new Set(Object.values(PDF_FONTS).flatMap((f) => Object.values(f)));

pdfmake.setFonts(PDF_FONTS);
pdfmake.setUrlAccessPolicy(() => false);
pdfmake.setLocalAccessPolicy((path) => STANDARD_FONT_NAMES.has(path));

export function renderInvoicePdf(input: InvoiceSheetInput): Promise<InvoicePdf> {
  return buildInvoicePdf(input, pdfmake as unknown as PdfMaker);
}
