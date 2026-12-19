import { app } from '@azure/functions';
import { z } from 'zod';
import { secured } from '../lib/http';
import { createParty, listFirms, listItems, listParties } from '../lib/masters';
import { partySchema } from '../lib/validation';

// GET /api/firms  -> the firms (letterheads) the invoice can be issued from
app.http('listFirms', {
  route: 'firms',
  methods: ['GET'],
  authLevel: 'anonymous', // auth is enforced in code by secured(); see ADR 0004
  handler: secured(async () => ({ jsonBody: await listFirms() })),
});

// GET /api/parties?q=pharma  -> customers for the "Billed to" picker
app.http('listParties', {
  route: 'parties',
  methods: ['GET'],
  authLevel: 'anonymous',
  handler: secured(async (req) => {
    const { q } = z.object({ q: z.string().trim().max(100).optional() }).parse({ q: req.query.get('q') ?? undefined });
    return { jsonBody: await listParties(q) };
  }),
});

// POST /api/parties  -> add a new customer from the invoice page
app.http('createParty', {
  route: 'parties',
  methods: ['POST'],
  authLevel: 'anonymous',
  handler: secured(async (req, ctx, user) => {
    const input = partySchema.parse(await req.json());
    const party = await createParty(input);
    ctx.log(`Customer ${party?.party_id} added by ${user.oid}`);
    return { status: 201, jsonBody: party };
  }),
});

// GET /api/items  -> saved items, suggested while typing a description
app.http('listItems', {
  route: 'items',
  methods: ['GET'],
  authLevel: 'anonymous',
  handler: secured(async () => ({ jsonBody: await listItems() })),
});
