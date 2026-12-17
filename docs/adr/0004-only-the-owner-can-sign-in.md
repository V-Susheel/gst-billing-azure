# ADR 0004: Only the business owner can sign in

- Status: Accepted
- Date: 2026-12-16

## Context

The app holds a family business's invoices, customer details and payments. Only the owner (and the admin who maintains it) may open it. It must stay on free tiers.

Constraints found while designing:

- Static Web Apps **Free** only runs *managed* functions: HTTP triggers only, no managed identity. Linking a separate Functions app ("bring your own") needs the **Standard** plan (paid).
- The API needs managed identity (SQL and Blob without secrets) and a timer trigger (archive job, ADR 0003).

## Decision

Two layers, both free:

1. **Static Web App (Free)** serves only the built frontend (HTML/JS). It contains no data; the same code is public on GitHub anyway.
2. **Standalone Function App (Flex Consumption)** is the only path to data. It accepts a request only if **all** of these pass:
   - a valid **Microsoft Entra ID access token** (signature checked against the tenant's published keys, issuer = our tenant, audience = our API, not expired);
   - the token carries the app role **`Billing.User`**;
   - the user's object ID is in the **`ALLOWED_USER_OIDS`** allow-list.

Identity setup:

- Users live in the maintainer's own Entra tenant (Entra ID Free). The owner gets one account, e.g. `owner@<tenant>.onmicrosoft.com`.
- Both app registrations are **single-tenant**, so no outside Microsoft account can even get a token.
- The API's service principal has **assignment required**; only the owner and the admin are assigned `Billing.User`.
- Tenant **security defaults** require Microsoft Authenticator (MFA) at sign-in. "Stay signed in" keeps the owner logged in on his laptop.
- The frontend uses MSAL.js (auth code + PKCE) and calls the API with a bearer token. CORS on the Function App allows only the Static Web App origin.

## Consequences

- A stolen link to the site shows a sign-in page and nothing else; a token from any other tenant, app or user is rejected (401/403).
- No passwords or keys are stored in app settings, Terraform or GitHub.
- Adding someone later (e.g. an accountant) is: create user → assign role → add object ID to the allow-list.
- Token validation is done in code (`api/src/lib/auth.ts`) with unit tests, rather than relying on platform auth, so it is testable and portable.
