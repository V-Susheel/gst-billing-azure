import pdfMake from 'pdfmake/build/pdfmake';
import helvetica from 'pdfmake/build/standard-fonts/Helvetica';
import times from 'pdfmake/build/standard-fonts/Times';
import { buildInvoiceWorkbook, XLSX_MIME } from '@shared/excel';
import { buildInvoicePdf, PDF_MIME } from '@shared/pdf-layout';
import type { InvoiceSheetInput } from '@shared/invoice';
import type { FileFormat } from '../types';

/**
 * Builds the Excel and PDF files in the browser, from the same layout code the API uses.
 * Only the demo uses this; it is loaded on first download, so the main page stays small.
 */
pdfMake.addFontContainer(helvetica);
pdfMake.addFontContainer(times);

export async function buildFile(input: InvoiceSheetInput, format: FileFormat): Promise<{ blob: Blob; fileName: string }> {
  if (format === 'pdf') {
    const pdf = await buildInvoicePdf(input, pdfMake);
    return { blob: new Blob([pdf.data as BlobPart], { type: PDF_MIME }), fileName: pdf.fileName };
  }
  const book = await buildInvoiceWorkbook(input);
  return { blob: new Blob([book.data as BlobPart], { type: XLSX_MIME }), fileName: book.fileName };
}
