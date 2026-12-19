import { app } from '@azure/functions';
import { secured } from '../lib/http';
import { cancelSchema, documentEditSchema, documentSchema, fileQuerySchema, searchSchema } from '../lib/validation';
import {
  cancelDocument, createDocument, getDocument, getExcelFile, getPdfFile, listRevisions, searchDocuments, updateDocument,
} from '../lib/documents';
import { XLSX_MIME } from '../lib/excel';
import { PDF_MIME } from '../lib/pdf-layout';

// POST /api/documents  -> save and issue a quotation, proforma or tax invoice
app.http('createDocument', {
  route: 'documents',
  methods: ['POST'],
  authLevel: 'anonymous', // auth is enforced in code by secured(); see ADR 0004
  handler: secured(async (req, ctx, user) => {
    const input = documentSchema.parse(await req.json());
    const saved = await createDocument(input, user.username || user.oid);
    ctx.log(`Issued ${saved.docNo} (firm ${input.firmId}) by ${user.oid}`);
    return { status: 201, jsonBody: saved };
  }),
});

// GET /api/documents?firmId=1&fiscalYear=2026-27&q=pharma  -> Invoices page search
app.http('searchDocuments', {
  route: 'documents',
  methods: ['GET'],
  authLevel: 'anonymous',
  handler: secured(async (req) => {
    const filter = searchSchema.parse(Object.fromEntries(req.query.entries()));
    return { jsonBody: await searchDocuments(filter) };
  }),
});

// GET /api/documents/{id}  -> open an old invoice
app.http('getDocument', {
  route: 'documents/{id:int}',
  methods: ['GET'],
  authLevel: 'anonymous',
  handler: secured(async (req) => {
    const doc = await getDocument(Number(req.params.id));
    return doc ? { jsonBody: doc } : { status: 404, jsonBody: { error: 'Invoice not found' } };
  }),
});

// GET /api/documents/{id}/file?format=xlsx|pdf  -> download the stored Excel copy, or a PDF made on demand
app.http('getDocumentFile', {
  route: 'documents/{id:int}/file',
  methods: ['GET'],
  authLevel: 'anonymous',
  handler: secured(async (req, ctx) => {
    const { format } = fileQuerySchema.parse({ format: req.query.get('format') ?? undefined });
    const id = Number(req.params.id);
    const file: { data: Uint8Array; fileName: string; pages?: number } | null =
      format === 'pdf' ? await getPdfFile(id) : await getExcelFile(id);
    if (!file) return { status: 404, jsonBody: { error: 'Invoice not found' } };
    if (file.pages && file.pages > 1) ctx.log(`PDF for document ${id} needed ${file.pages} pages`);
    return {
      status: 200,
      body: file.data,
      headers: {
        'Content-Type': format === 'pdf' ? PDF_MIME : XLSX_MIME,
        'Content-Disposition': `attachment; filename="${file.fileName}"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    };
  }),
});

// PUT /api/documents/{id}  -> change a saved document; the previous version is kept
app.http('updateDocument', {
  route: 'documents/{id:int}',
  methods: ['PUT'],
  authLevel: 'anonymous',
  handler: secured(async (req, ctx, user) => {
    const { expectedRevision, changeReason, ...input } = documentEditSchema.parse(await req.json());
    const id = Number(req.params.id);
    const result = await updateDocument(id, input, expectedRevision, user.username || user.oid, changeReason ?? null);
    ctx.log(`Document ${id} changed to revision ${result.revision} by ${user.oid}`);
    return { jsonBody: result };
  }),
});

// POST /api/documents/{id}/cancel  -> cancel; the number stays used and the files say CANCELLED
app.http('cancelDocument', {
  route: 'documents/{id:int}/cancel',
  methods: ['POST'],
  authLevel: 'anonymous',
  handler: secured(async (req, ctx, user) => {
    const { reason, expectedRevision } = cancelSchema.parse(await req.json());
    const id = Number(req.params.id);
    const result = await cancelDocument(id, reason, expectedRevision, user.username || user.oid);
    ctx.log(`Document ${id} cancelled by ${user.oid}`);
    return { jsonBody: result };
  }),
});

// GET /api/documents/{id}/revisions  -> change history
app.http('listRevisions', {
  route: 'documents/{id:int}/revisions',
  methods: ['GET'],
  authLevel: 'anonymous',
  handler: secured(async (req) => ({ jsonBody: await listRevisions(Number(req.params.id)) })),
});
