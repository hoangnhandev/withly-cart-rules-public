# Pre-submission review

**App:** Withly Cart Rules
**Date:** 2026-10-15
**Scope:** Source, tests, and docs in this change. No Partner Dashboard changes, no `shopify app deploy`, no hosting.

The 2026-10-15 audit in `docs/production-readiness-checklist.md` stays as the original NO-GO record. This file is the follow-up checklist. Status values:

- **done** — already true before this change, or reconfirmed in source.
- **done-in-this-PR** — changed here. Automated checks cover the code path. Production evidence is still listed under blocked where a live host is required.
- **blocked-needs-owner** — needs a Partner app, DNS, legal publication, listing assets, or a pricing decision.

## Original findings

| ID | Status | What changed |
|---|---|---|
| F01 Secret in Docker context | done-in-this-PR | `.dockerignore` excludes dotenv, `.git`, `.shopify`, SQLite, `plans/`, and `docs/`. Image was not built here (no Docker). |
| F02 Snapshot over 10,000 bytes | done-in-this-PR | Both snapshots are measured in UTF-8 bytes before an activating save and before `metafieldsSet`. Over the limit, the save is rejected and checkout keeps the previous configuration. |
| F03 Overlapping active rules | done-in-this-PR | A PostgreSQL advisory transaction lock per shop wraps create, update, delete, and publish. |
| F04 DB and Shopify not one transaction | done-in-this-PR | The same lock is held across the Shopify write. A definite rejection rolls the row back. An ambiguous response is read back; if the outcome is still unknown, the row stays and the merchant is told to sync from Home. |
| F05 Production config and API versions | done-in-this-PR | Admin API and webhooks are `2026-10`. Production config is the committed `shopify.app.toml` (client id `abae854572a905c71b32e09d1d06ede9`, host `https://withly-cart-rules.withly.org`). There is no staging app. `automatically_update_urls_on_dev` is `false`. Local dev uses an uncommitted config from `shopify app config link --config dev`. |
| F06 Public legal URLs | done-in-this-PR | `/legal/faq`, `/legal/privacy`, and `/legal/terms` are public. The footer points at them. Embedded `/app/privacy` remains behind admin auth. |
| F07 Container pipeline | done-in-this-PR for the Dockerfile; blocked-needs-owner for a clean image build | Multi-stage Node 22 Dockerfile copies workspace manifests before `npm ci`. `Dockerfile.test` and Compose healthcheck were updated. Docker is not available in the review environment, so the image was not built. |

Function extensions stay on API `2026-01` (stable through 2027-01-16). Bumping them needs Shopify CLI typegen and is blocked-needs-owner before that date.

## App Store requirements checked from source

| Requirement | Status |
|---|---|
| Session tokens / embedded admin auth via App Bridge | done — `AppProvider` in `app/routes/app.tsx` |
| Install does not require typing a shop domain | done-in-this-PR for copy on `/`. `/auth/login` remains for `shopify app dev` and is not part of the App Store install path |
| Mandatory compliance webhooks, HMAC via `authenticate.webhook` | done — per-topic routes, matching Withly Profit |
| Uninstall and shop redact do not delete a newer install | done-in-this-PR |
| Customer redact/data request do not echo buyer data | done-in-this-PR |
| Least scopes, no `write_products` | done — `.env.example` aligned in this change |
| GraphQL Admin API, stable version | done-in-this-PR — `2026-10` |
| Billing API | blocked-needs-owner — recommended listing price is Free, so Billing API is not implemented. A paid launch needs it first |
| Public privacy policy and support contact | done-in-this-PR in the app. withly.org pages are blocked-needs-owner |
| TLS, production hostname, automated checks | blocked-needs-owner |
| Listing assets, screencast, reviewer credentials, emergency contact | blocked-needs-owner — copy is drafted |
| Built for Shopify application | blocked-needs-owner — needs production performance evidence |
| Function instruction and input benchmarks | blocked-needs-owner — not measured. Do not claim an execution-time number |
| Real webhook HTTPS delivery and checkout on a dev store | blocked-needs-owner |

## Conventions compared with the launched Withly apps

| Convention | This app |
|---|---|
| Production `shopify.app.toml` only | Current. No staging config. Local dev config stays uncommitted |
| Dokku `Procfile` and `app.json` predeploy | matched, web process only |
| Multi-stage Dockerfile | matched, Node 22 instead of Node 20 |
| Compliance routes | per topic, like Profit. Inbox uses one `/webhooks/compliance` route |
| GDPR retry worker | not shipped. Profit has one because of its job queue. This app has no queue |
| Legal pages and footer | in-app `/legal/*` until `withly.org/en/apps/withly-cart-rules/*` is published |
| Webhook API version | `2026-10`. The other apps were on older stable versions when those files were captured |
| `automatically_update_urls_on_dev` on hosted configs | `false` here. The other apps left it `true` |

## Verification in this change

- `npm test`: 234 passed.
- `npm run lint`, `npm run typecheck`, and `npm run build`: passed.
- A local production server returned HTTP 200 for `/`, `/legal/faq`, `/legal/privacy`, `/legal/terms`, and `/api/healthcheck`. The health body reported the database check and did not include a connection string or token. `/app/privacy` without a session returned 410.
- The embedded admin was not opened in Shopify Admin. There is no development store session in this environment.
- The Docker image was not built. Docker is not installed in this environment.
- Function WASM binaries and instruction budgets were not built or measured.

## Still required before submission

See the owner steps in the pull request. Nothing in this file is a production go-ahead.
