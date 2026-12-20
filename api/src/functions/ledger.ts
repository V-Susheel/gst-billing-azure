import { app } from '@azure/functions';
import { z } from 'zod';
import { secured } from '../lib/http';
import {
  allocatePayment, createPurchaseBill, listPayments, listPurchaseBills, openItems, outstanding, recordPayment, statement,
  voidPayment, voidPurchaseBill,
} from '../lib/ledger';
import { allocateSchema, fiscalYearOf, ledgerQuerySchema, paymentSchema, purchaseBillSchema, voidSchema } from '../lib/validation';

/** The ledger API (Day 7). All routes go through the same sign-in checks (ADR 0004). */

const currentFy = () => fiscalYearOf(new Date().toISOString().slice(0, 10));
const query = (req: { query: URLSearchParams }) =>
  ledgerQuerySchema.parse(Object.fromEntries([...req.query.entries()].filter(([, v]) => v !== '')));

// GET /api/ledger/outstanding?firmId=1&fiscalYear=2026-27  -> every party's balance
app.http('ledgerOutstanding', {
  route: 'ledger/outstanding',
  methods: ['GET'],
  authLevel: 'anonymous',
  handler: secured(async (req) => {
    const q = query(req);
    return { jsonBody: await outstanding(q.firmId, q.fiscalYear ?? currentFy()) };
  }),
});

// GET /api/ledger/statement?firmId=1&partyId=3&fiscalYear=2026-27  -> one party's statement
app.http('ledgerStatement', {
  route: 'ledger/statement',
  methods: ['GET'],
  authLevel: 'anonymous',
  handler: secured(async (req) => {
    const q = query(req);
    if (!q.partyId) return { status: 400, jsonBody: { error: 'partyId is required' } };
    return { jsonBody: await statement(q.firmId, q.partyId, q.fiscalYear ?? currentFy()) };
  }),
});

// GET /api/ledger/open-items?firmId=1&partyId=3&direction=RECEIVED  -> unpaid invoices / bills, oldest first
app.http('ledgerOpenItems', {
  route: 'ledger/open-items',
  methods: ['GET'],
  authLevel: 'anonymous',
  handler: secured(async (req) => {
    const q = query(req);
    const direction = z.enum(['RECEIVED', 'PAID']).parse(req.query.get('direction') ?? 'RECEIVED');
    if (!q.partyId) return { status: 400, jsonBody: { error: 'partyId is required' } };
    return { jsonBody: await openItems(q.firmId, q.partyId, direction) };
  }),
});

// GET /api/payments?firmId=1[&fiscalYear][&partyId]  |  POST /api/payments
app.http('listPayments', {
  route: 'payments',
  methods: ['GET'],
  authLevel: 'anonymous',
  handler: secured(async (req) => ({ jsonBody: await listPayments(query(req)) })),
});

app.http('recordPayment', {
  route: 'payments',
  methods: ['POST'],
  authLevel: 'anonymous',
  handler: secured(async (req, ctx, user) => {
    const input = paymentSchema.parse(await req.json());
    const result = await recordPayment(input, user.username || user.oid);
    ctx.log(`Payment ${result.paymentId} (${input.direction}) recorded by ${user.oid}`);
    return { status: 201, jsonBody: result };
  }),
});

// POST /api/payments/{id}/allocate  -> use an advance against invoices
app.http('allocatePayment', {
  route: 'payments/{id:int}/allocate',
  methods: ['POST'],
  authLevel: 'anonymous',
  handler: secured(async (req, _ctx, user) => {
    const { allocations } = allocateSchema.parse(await req.json());
    return { jsonBody: await allocatePayment(Number(req.params.id), allocations, user.username || user.oid) };
  }),
});

// POST /api/payments/{id}/void
app.http('voidPayment', {
  route: 'payments/{id:int}/void',
  methods: ['POST'],
  authLevel: 'anonymous',
  handler: secured(async (req, ctx, user) => {
    const { reason } = voidSchema.parse(await req.json());
    await voidPayment(Number(req.params.id), reason, user.username || user.oid);
    ctx.log(`Payment ${req.params.id} voided by ${user.oid}`);
    return { status: 204 };
  }),
});

// GET /api/purchase-bills?firmId=1  |  POST /api/purchase-bills  |  POST /api/purchase-bills/{id}/void
app.http('listPurchaseBills', {
  route: 'purchase-bills',
  methods: ['GET'],
  authLevel: 'anonymous',
  handler: secured(async (req) => ({ jsonBody: await listPurchaseBills(query(req)) })),
});

app.http('createPurchaseBill', {
  route: 'purchase-bills',
  methods: ['POST'],
  authLevel: 'anonymous',
  handler: secured(async (req, _ctx, user) => {
    const input = purchaseBillSchema.parse(await req.json());
    return { status: 201, jsonBody: await createPurchaseBill(input, user.username || user.oid) };
  }),
});

app.http('voidPurchaseBill', {
  route: 'purchase-bills/{id:int}/void',
  methods: ['POST'],
  authLevel: 'anonymous',
  handler: secured(async (req) => {
    const { reason } = voidSchema.parse(await req.json());
    await voidPurchaseBill(Number(req.params.id), reason);
    return { status: 204 };
  }),
});
