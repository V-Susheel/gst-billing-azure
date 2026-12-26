# ADR 0005: Demo, test and production environments

- Status: Accepted; implemented (demo on Day 5, test environment and pipeline on Day 8)
- Date: 2026-12-17

## Context

- The owner must only ever see changes that have already been tried.
- The maintainer wants a public link for a resume where anyone can try the app, without being able to read or write real data.
- Everything must stay at ₹0.

## Decision

Three environments, all on free tiers:

| | Demo | Test | Production |
|---|---|---|---|
| Who | Anyone (resume link) | Maintainer only | Owner + maintainer |
| Sign-in | None | Entra ID, allow-list = maintainer | Entra ID, allow-list = owner + maintainer |
| Data | Fictional sample data in the browser; nothing saved | Own free Azure SQL database | Real data |
| Hosting | Its own Static Web App (Free) | Static Web App + Function App + SQL (`environment = "dev"`) | Same stack (`environment = "prod"`) |
| Deploys | With production | On merge to `main` | Only after manual approval in a GitHub `production` environment |

- **Demo mode** is a build flag in the web app. It never calls the API. Invoice maths (`money.ts`, `words.ts`) and file generation (`excel.ts`, Day 4's PDF) are browser-safe, so downloads work in the demo from the same code.
- **Promotion**: one build per merge; the same artifact is deployed to test and, after approval, to production. The web page reads its per-environment settings from `/config.json`, written at deploy time, so nothing environment-specific is baked into the build. Database migrations run on test first.
- **No stored credentials**: each environment has its own deploy identity, trusted only for GitHub Actions jobs in the matching GitHub environment (`repo:<owner>/<repo>:environment:test|production`, OpenID Connect). It can publish to that environment's Function App and Static Web Apps and nothing else; the Static Web Apps deployment token is read at deploy time and masked.
- **Smoke test after every deployment**: API health, sign-in required (401) on protected routes, the page loads, points at the right API, and sends its security headers. A failed test stops the run before production.
- **Database migrations stay manual** for now: the pipeline lists new migration files in the run summary and warns on each deployment, so they are run on test, then on production before approving.
- **Repository**: public, with a ruleset on `main` (pull request required, CI checks must pass, no force push or deletion), approval required for workflows from outside contributors, secret scanning with push protection, Dependabot.

## Consequences

- Free-tier headroom: Static Web Apps Free allows 10 apps per subscription; the SQL free offer allows up to 10 databases per subscription, each with its own monthly allowance; the Functions free grant is shared across all function apps in the subscription.
- The test database also pauses when idle; the first test request of the day is slow.
- Every pull request runs all CI checks (no path filters on `pull_request`), so they can all be required.
