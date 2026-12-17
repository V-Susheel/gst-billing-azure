import { app } from '@azure/functions';
import { secured } from '../lib/http';

// GET /api/me -> who is signed in; the frontend calls this first to confirm access.
app.http('me', {
  route: 'me',
  methods: ['GET'],
  authLevel: 'anonymous',
  handler: secured(async (_req, _ctx, user) => ({ jsonBody: { name: user.name, username: user.username } })),
});

// GET /api/health -> liveness only; returns no data and needs no sign-in.
app.http('health', {
  route: 'health',
  methods: ['GET'],
  authLevel: 'anonymous',
  handler: async () => ({ jsonBody: { status: 'ok' } }),
});
