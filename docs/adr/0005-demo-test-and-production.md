# ADR 0005: Demo, test and production environments

- Status: Accepted (demo mode on Day 5, test environment and pipeline on Day 8)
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
| Deploys | On merge to `main` | On merge to `main` | Only after manual approval in a GitHub `production` environment |

- **Demo mode** is a build flag in the web app. It never calls the API. Invoice maths (`money.ts`, `words.ts`) and file generation (`excel.ts`, Day 4's PDF) are browser-safe, so downloads work in the demo from the same code.
- **Promotion**: one build per merge; the same artifact is deployed to test and, after approval, to production. Database migrations run on test first.
- **Repository**: public, with a ruleset on `main` (pull request required, CI checks must pass, no force push or deletion), approval required for workflows from outside contributors, secret scanning with push protection, Dependabot.

## Consequences

- Free-tier headroom: Static Web Apps Free allows 10 apps per subscription; the SQL free offer allows up to 10 databases per subscription, each with its own monthly allowance; the Functions free grant is shared across all function apps in the subscription.
- The test database also pauses when idle; the first test request of the day is slow.
- Every pull request runs all CI checks (no path filters on `pull_request`), so they can all be required.
