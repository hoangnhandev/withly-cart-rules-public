# Repository Guidelines

## Project Overview
`wholesale-cart-rules` is an embedded Shopify application providing deterministic, server-side enforcement of B2B wholesale order constraints and volume-tiered discounts.
- **Problem Solved**: Replaces easily bypassable storefront JavaScript validations and eliminates the need for expensive Shopify Plus B2B subscriptions or Checkout UI Extensions.
- **Mechanism**: Enforces Minimum Order Quantities (MOQ) and packaging case-pack multiples at checkout via Shopify Functions validation (`cart.validations.generate.run`), and computes quantity-tier percentage discounts via Shopify Functions discounts (`cart.lines.discounts.generate.run`).
- **Privacy & Security**: Operates strictly on cart line quantities and product/variant IDs; zero buyer PII (names, emails, shipping addresses) is read, stored, or processed.

---

## Architecture & Data Flow

### High-Level Components
1. **Embedded Admin App (`app/`)**: Full-stack React Router v7 / Vite application running in Node.js, authenticating merchant sessions via `@shopify/shopify-app-react-router`.
2. **Database & Persistence (`prisma/`)**: SQLite in development (PostgreSQL-compatible) via Prisma ORM storing sessions, merchant rule configurations, and Shopify Function owner GID bindings.
3. **Shopify Function Extensions (`extensions/*`)**: Two TypeScript extensions compiled to WebAssembly (`dist/function.wasm`) executing at the edge inside Shopify's checkout/cart engine (API Version `2026-10`).

### End-to-End Data Flow
```
[Merchant Admin UI] (React Router Form: app/routes/app.rules.$id.tsx)
        │
        ▼ (POST action with FormData)
[Domain Validation & Storage] (app/domain/rule-service.server.ts)
  • Validate single rule invariants (validateRule)
  • Validate multi-rule conflicts & overlap (validateRuleCollection)
  • Atomic write to Prisma DB within transaction
        │
        ▼ (publishAllSnapshots: derives version 1 JSON payloads)
[Shopify Admin GraphQL API]
  • deriveValidationConfig() -> payload for Cart Checkout Validation function
  • deriveDiscountConfig()   -> payload for Automatic Discount App Node
  • Atomic metafieldsSet under namespace "$app:wholesale_rules":
      - key "cart_validation" on Validation Function owner
      - key "discount_config" on Discount Automatic Node owner
  • Resolves & persists owner GIDs in ShopFunctionBinding table
        │
        ▼
[Storefront Cart & Checkout Execution] (Edge / WebAssembly)
  • Buyer updates cart / proceeds to checkout
  • Shopify executes Wasm functions with run.graphql inputs:
      - cart-checkout-validation: Emits blocking errors if quantity < moq or quantity % casePack !== 0
      - tier-discount: Evaluates line quantities via O(N) scan; applies highest eligible percentage discount
```

---

## Key Directories

| Directory | Purpose |
|---|---|
| `app/` | Core application source: React Router v7 routes, domain services, UI components |
| `app/domain/` | Pure domain schemas, invariant validation, snapshot derivation, and server-only rule service |
| `app/routes/` | Route handlers: admin dashboard (`app._index.tsx`), rule editors (`app.rules.$id.tsx`, `app.rules.new.tsx`), webhooks |
| `app/components/` | Polaris / React components (`RuleForm.tsx` with dynamic tier builder and live calculator) |
| `extensions/` | Shopify Function npm workspaces (`tier-discount`, `cart-checkout-validation`) |
| `extensions/*/src/` | Function entry points (`run.ts`), GraphQL queries (`run.graphql`), and unit tests (`run.test.ts`) |
| `prisma/` | Database schema (`schema.prisma`) and SQLite migration files (`prisma/migrations/`) |
| `test/` | Application test suites: domain unit tests, service integration tests, route action tests, fixtures |
| `test/fixtures/` | Reusable typed domain fixtures (`rule-fixtures.ts`) for tests |
| `docs/` | Architecture specs (`rule-contract.md`), demo runbooks (`demo-runbook.md`), decision journals |
| `plans/` | Implementation roadmaps, phase specifications, and progress reports |

---

## Development Commands

### Core App Lifecycle
```bash
# Install dependencies across root and extension workspaces
npm install

# Initialize database schema and run SQLite migrations
npm run setup

# Link a local dev app once. Writes gitignored shopify.app.dev.toml.
# Do not commit that file or SHOPIFY_API_SECRET. shopify.app.toml stays the production app.
npm run config:link

# Start local dev server with Shopify CLI tunnel and HMR (`shopify app dev --config dev`)
npm run dev

# Run full TypeScript typecheck (route typegen + tsc)
npm run typecheck

# Run ESLint across codebase
npm run lint

# Build production bundles (build/client and build/server)
npm run build

# Start production server
npm run start
```

### Database & Prisma
```bash
# Apply pending migrations
npx prisma migrate deploy

# Create new migration from schema changes
npx prisma migrate dev --name <migration_name>

# Regenerate Prisma Client
npx prisma generate

# Inspect SQLite database in GUI
npx prisma studio
```

### Shopify CLI & Extensions
```bash
# Deploy production shopify.app.toml and extensions (`shopify app deploy --config shopify.app.toml --allow-updates`)
npm run deploy

# Generate Function types from GraphQL schema (within extension dir)
npm --prefix extensions/tier-discount run typegen
npm --prefix extensions/cart-checkout-validation run typegen

# Build Function WASM binaries
npm --prefix extensions/tier-discount run build
npm --prefix extensions/cart-checkout-validation run build

# Preview Function execution with mock input
npm --prefix extensions/tier-discount run preview
```

---

## Code Conventions & Common Patterns

### Server vs. Client Boundary
- **`.server.ts` Suffix**: All modules importing Node.js APIs (`node:crypto`), Prisma (`db.server.ts`), or Shopify server secrets (`shopify.server.ts`) MUST use the `.server.ts` suffix (e.g., `rule-service.server.ts`).
- **Never Import Server Code in Client Components**: `RuleForm.tsx` and UI components must only import pure schemas (`rule-schema.ts`) and types (`types.ts`).

### Naming Conventions
- **Files & Directories**: `kebab-case` for TypeScript modules, tests, styles, and configs (e.g., `rule-service.server.ts`, `run.test.ts`, `rule-fixtures.ts`).
- **React Components**: `PascalCase` matching file names (e.g., `RuleForm.tsx`).
- **Domain Types & Interfaces**: `PascalCase` (e.g., `WholesaleRule`, `DiscountTier`, `ValidationFunctionConfig`).
- **Functions & Variables**: `camelCase` (e.g., `validateRule`, `deriveDiscountConfig`, `selectEligibleTier`).
- **Constants**: `UPPER_SNAKE_CASE` (e.g., `CURRENT_RULE_SCHEMA_VERSION`, `PRODUCT_GID_REGEX`).

### Domain Invariants & Validation (`app/domain/rule-schema.ts`)
- **Strict Invariants**:
  - `moq >= 1` and `casePackMultiple >= 1` (safe positive integers).
  - `moq % casePackMultiple === 0` (MOQ must be an exact multiple of the case pack).
  - Every tier `minQuantity >= moq` and `minQuantity % casePackMultiple === 0`.
  - Tiers strictly monotonic: $minQuantity_{i} > minQuantity_{i-1}$ and $percentage_{i} > percentage_{i-1}$ ($percentage \in (0, 100]$).
  - Target GIDs must match regex: `gid://shopify/Product/{id}` or `gid://shopify/ProductVariant/{id}`. Variant rules strictly require a parent `productId`.
- **Target Overlap Policy**:
  - Zero duplicate active rules on identical target GIDs.
  - Hierarchical block: If a parent product rule is active, no child variant rule may be active on that product.
- **Error Results Pattern**:
  - Domain functions return strongly typed result objects `{ valid: boolean; errors: RuleValidationError[] }` or `{ success: true; rule } | { success: false; errors }` rather than throwing untyped errors.

### Shopify Function Performance Patterns (`extensions/*/src/run.ts`)
- **Zero Allocations in Critical Loop**: To adhere strictly to Shopify Wasm execution limits (< 5ms), avoid repeated `.filter().sort()` allocations.
- **Single-Pass Tier Scan**: Scan tiers in a single $O(N)$ pass (`selectEligibleTier`) to determine the highest qualifying discount percentage.
- **Cart Line Targeting**: Use `targets: [{ cartLine: { id: line.id } }]` with `DiscountApplicationStrategy.All` to ensure discounts apply strictly to eligible cart lines without bleeding into identical variants on other lines.

### Database Operations & Tenant Scoping
- **Tenant Isolation**: Every database query and update MUST include the authenticated `shop` parameter (`where: { id, shop }` or `where: { shop }`). Never query or mutate by `id` alone.
- **Transactions**: State-modifying operations (create, update, toggle, delete) execute inside `prisma.$transaction` to guarantee consistency between DB rules and published function snapshots.

---

## Important Files

| File | Purpose |
|---|---|
| `app/shopify.server.ts` | Shopify App bridge and authentication config (`authenticate.admin`, session storage) |
| `app/db.server.ts` | Prisma Client singleton instance |
| `app/domain/types.ts` | Canonical domain models, rule interfaces, and snapshot payload contracts |
| `app/domain/rule-schema.ts` | Pure invariant validators, overlap checkers, and snapshot derivation functions |
| `app/domain/rule-service.server.ts` | Server data access, Prisma transactions, and GraphQL snapshot publishing pipelines |
| `app/components/RuleForm.tsx` | Merchant UI form with live threshold calculator and tier configuration |
| `app/routes/app.rules.$id.tsx` | Route action/loader for viewing, editing, and deleting individual rules |
| `extensions/tier-discount/src/run.ts` | WebAssembly function applying volume tier discounts to cart lines |
| `extensions/cart-checkout-validation/src/run.ts` | WebAssembly function validating MOQ and case-pack multiples at checkout |
| `prisma/schema.prisma` | Database schema: `WholesaleRule`, `ShopFunctionBinding`, `Session` |
| `shopify.app.toml` | Production app configuration for `https://withly-cart-rules.withly.org` (client id `abae854572a905c71b32e09d1d06ede9`, organization Withly). Scopes: `read_products`, `read_validations`, `write_validations`, `write_discounts`. Local dev uses an uncommitted `shopify.app.dev.toml` from `shopify app config link --config dev`. |
| `vite.config.ts` | Vite bundler config with React Router plugin and HMR tunneling |
| `vitest.config.ts` | Root test runner configuration |

---

## Runtime/Tooling Preferences

- **Runtime**: **Node.js `>=22.12`** (Node 22 LTS or Node 24).
  - **Constraint**: Do **NOT** run with Bun. Shopify CLI tunneling, Prisma binaries, and React Router v7 Vite server bindings require standard Node.js runtime.
- **Package Manager**: **`npm`** (active lockfile `package-lock.json`).
  - Monorepo configured via npm workspaces (`extensions/*`). Use `npm run <script>` or `npm --prefix extensions/<name> run <script>`.
- **TypeScript**: Strict mode enabled (`"strict": true`, `"noEmit": true`, `"isolatedModules": true`, ES2022 target).
- **Code Style**: 2-space indentation, trailing semicolons, LF line endings, managed by ESLint 8 (`.eslintrc.cjs`) and `.editorconfig`.

---

## Testing & QA

### Test Framework
- **Framework**: **Vitest** (`^3.0.0`) configured at the project root (`vitest.config.ts`).
- **Discovered Test Paths**: Root Vitest discovers all `**/*.test.ts` files across both the app (`test/**/*.test.ts`) and extensions (`extensions/*/src/*.test.ts`).

### Test Suites Structure
1. **Domain Unit Tests (`test/domain/rule-schema.test.ts`)**: Pure unit tests verifying integer safety, GID formats, tier monotonicity, collection overlap, and config derivation.
2. **Domain Service Integration Tests (`test/domain/rule-service.test.ts`)**: Integration tests using real local SQLite database (`prisma`) with tenant boundary verification and stubbed Shopify Admin GraphQL clients.
3. **Route Action Tests (`test/routes/rules-routes.test.ts`)**: Integration tests invoking React Router actions with native `Request` and `FormData` objects and mocked `authenticate.admin`.
4. **Extension Function Tests (`extensions/*/src/run.test.ts`)**: Pure unit tests evaluating checkout input payloads, malformed metafield fallbacks, version mismatches, and tier boundaries.

### Running Tests
```bash
# Run entire test suite once (106 tests across 5 suites)
npm test

# Run tests in watch mode during development
npm run test:watch

# Run a specific test suite
npx vitest run test/domain/rule-schema.test.ts
npx vitest run test/domain/rule-service.test.ts
npx vitest run test/routes/rules-routes.test.ts
npx vitest run extensions/tier-discount/src/run.test.ts
npx vitest run extensions/cart-checkout-validation/src/run.test.ts

# Run tests matching a specific test name pattern
npx vitest run -t "rejects active target overlap"

# Run tests with coverage reporting
npx vitest run --coverage
```

### Mocking Guidelines
- **Shopify Authentication**: Mock `authenticate.admin` using `vi.mock("../../app/shopify.server")` in route tests.
- **Admin GraphQL Client**: Pass stubbed `{ graphql: async (query, options) => { ... } }` clients to service publishing functions to assert mutation structure without network calls.
- **Prisma / Database**: Use the real local SQLite test database for service tests; always clean up tenant data in `beforeEach`.
