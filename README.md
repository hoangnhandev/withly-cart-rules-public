# Withly Cart Rules

A deterministic Shopify embedded application that enforces wholesale Minimum Order Quantity (MOQ) and Case-Pack Multiples, and applies volume-tiered discounts via server-side Shopify Functions.
---

## 1. Portfolio Case Study & Executive Summary

### Problem
Wholesale merchants often need to enforce operational order constraints—such as Minimum Order Quantities (MOQ) and case-pack batch multiples—while rewarding bulk buyers with quantity-tiered percentage discounts. Traditional storefront apps enforce rules via client-side JavaScript, which can be bypassed via direct API cart manipulation, inspect element, or third-party checkout flows. Enterprise B2B features typically require Shopify Plus subscriptions.

### Solution
`Withly Cart Rules` implements a deterministic, server-side architecture using standard **Shopify Functions**:
- **Cart & Checkout Validation Function (`cart.validations.generate.run`)**: Intercepts checkout submissions and enforces MOQ and case-pack multiples at the Shopify backend checkout boundary.
- **Volume Tier Discount Function (`cart.lines.discounts.generate.run`)**: Evaluates cart line quantities against configured tiers and applies the highest eligible percentage discount.
- **Embedded Admin**: React Router 7 application providing persistent onboarding guidance, live preview, strict invariant validation, active target overlap rejection, and snapshot publication to Function owner metafields. A per-shop database lock covers the save and the Shopify write. An ambiguous Shopify response is read back.
### Platform Boundary & Compatibility
- **Zero Shopify Plus Requirement**: Operates exclusively with standard Shopify Function APIs. Compatible with standard development stores and merchant plans.
- **No Checkout UI Extension**: All validation errors appear as native Shopify checkout errors; all discounts appear as native line-item discounts.
- **Checkout functions**: Validation and discounts run in Shopify Functions. They do not call this app over the network during checkout. Instruction and input budgets are documented by Shopify and were not benchmarked in this repository.

---

## 2. Architecture & Data Flow

```text
┌─────────────────────────────────────────────────────────────┐
│                       Embedded Admin                        │
│  - React Router 7 + Polaris Design + Prisma PostgreSQL     │
│  - Save-Time Invariant & Overlap Validation                 │
│  - Live Rule & Discount Tier Calculation Preview            │
└──────────────────────────────┬──────────────────────────────┘
                               │
                Locked snapshot publish action
                               │
               ┌───────────────┴───────────────┐
               ▼                               ▼
┌──────────────────────────────┐ ┌──────────────────────────────┐
│ Validation Owner Metafield   │ │ Discount Owner Metafield     │
│ $app:wholesale_rules:        │ │ $app:wholesale_rules:        │
│ cart_validation (Version 1)  │ │ discount_config (Version 1)  │
└──────────────┬───────────────┘ └──────────────┬───────────────┘
               │                                │
               ▼                                ▼
┌──────────────────────────────┐ ┌──────────────────────────────┐
│ Cart & Checkout Validation   │ │ Tier Discount Function       │
│ Function (purchase.validation)│ │ (purchase.product-discount)  │
│ - Blocks quantity < MOQ      │ │ - Evaluates line quantity    │
│ - Blocks quantity % pack != 0│ │ - Selects highest tier %     │
└──────────────────────────────┘ └──────────────────────────────┘
```

---

## 3. Rule Invariants & Semantic Guarantees

1. **Targeting & Overlap Invariant**:
   - Rules target either an entire product (`targetType: "product"`) or specific variant (`targetType: "variant"`).
   - **No Implicit Precedence**: Overlapping active rules (e.g. an active product rule and an active rule on one of its variants) are strictly rejected at save time.
2. **MOQ & Case-Pack Multiples**:
   - `moq >= casePackMultiple` and `moq % casePackMultiple === 0`.
   - Both must be positive safe integers.
3. **Quantity Discount Tiers**:
   - `minQuantity >= moq` and `minQuantity % casePackMultiple === 0`.
   - Tiers must have strictly increasing quantities and strictly increasing discount percentages.
   - The Discount Function selects the **highest eligible tier** (`quantity >= minQuantity`).
4. **Lifecycle Isolation**:
   - `draft` and `disabled` rules are completely excluded from published Function snapshots.
   - Updating or deleting an active rule republishes both Function metafields in one `metafieldsSet` mutation while the shop lock is held. The database row and Shopify are reconciled by that lock and, when the response is ambiguous, by reading the metafields back. They are not one distributed transaction. Quantity is evaluated per cart line.

---

## 4. Getting Started & Development

### Prerequisites
- Node.js >= 22.12 (Node.js 24 recommended)
- npm >= 10
- Docker & Docker Compose (v5+) for PostgreSQL 18
- Shopify Partner account with an active Development Store
- Shopify CLI (`@shopify/cli`)

### Setup Instructions
1. **Clone and install dependencies:**
   ```bash
   npm install
   ```

2. **Start PostgreSQL 18 with Docker Compose:**
   ```bash
   npm run db:up
   # Or: docker compose up -d postgres
   ```

3. **Initialize Prisma database & migrations:**
   ```bash
   npm run setup
   ```

4. **Link a development Shopify app once per machine:**
   ```bash
   npm run config:link
   ```
   This runs `shopify app config link --config dev` and writes `shopify.app.dev.toml`. That file and `.env` (including `SHOPIFY_API_SECRET`) stay uncommitted. The committed `shopify.app.toml` is the production app at `https://withly-cart-rules.withly.org`.

5. **Start the local development server:**
   ```bash
   npm run dev
   ```
   This runs `shopify app dev --config dev` against the linked development app.
---

## 5. Automated Verification & Quality Gates

The Vitest suite covers domain invariants, transactional state, route actions, and Shopify Function fixtures. Run it to see the current count:

```bash
# Run automated tests inside isolated Docker test container (Postgres 18):
npm run test:docker

# Or run all vitest tests directly on host (requires running Postgres 18 via npm run db:up):
npm test

# Run TypeScript typechecks
npm run typecheck

# Run linter
npm run lint
```

### Test coverage

- Extension tests cover tier boundaries, malformed configurations, MOQ, and case-pack errors.
- Domain tests cover invariant validation, snapshot size, shop lifecycle, and concurrent publishes.
- Route tests cover loaders, actions, publication rollback, and compliance webhooks.

App Store listing, submission, deployment, and the pre-submission checklist are in `docs/`.

---

## 6. Related Documentation

- `docs/demo-runbook.md`: Development-store smoke test protocol and step-by-step reproduction instructions.
- `docs/rule-contract.md`: Full architectural specification of canonical schemas, derived snapshots, and security boundaries.
- `docs/app-store-listing.md`: Listing copy and reviewer instructions.
- `docs/shopify-app-store-submission-guide.md`: Partner form sections and pre-submission checklist.
- `docs/deployment.md`: Production host, Dokku image release, Shopify deploy, and local dev config.
- `docs/pre-submission-review.md`: Readiness status after the 2026-10-15 audit.
- `plans/261005-2346-wholesale-cart-rules/`: Multi-phase implementation roadmap and validation logs.
