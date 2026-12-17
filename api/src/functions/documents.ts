import { app } from '@azure/functions';
import { secured } from '../lib/http';
import { documentSchema, searchSchema } from '../lib/validation';
import { createDocument, getDocument, searchDocuments } from '../lib/documents';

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
