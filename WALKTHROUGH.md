# Withly Cart Rules — Technical Walkthrough

Written deep-dive for code review. Covers the three areas requested: **architecture**, **system design**, and **data structures & algorithms** — with pointers to the exact files.

---

## 1. Architecture

Three runtime components, one hard rule: **checkout logic never calls the app over the network.**

```
┌──────────────────────────────────────────────┐
│ Embedded Admin (React Router 7 + Vite)       │
│ Polaris UI · Prisma + PostgreSQL             │
│ app/routes/app.*.tsx · app/domain/*          │
└──────────────┬───────────────────────────────┘
               │ metafieldsSet (versioned JSON snapshots)
               ▼
┌──────────────────────────────────────────────┐
│ Shopify Functions (compiled to Wasm)         │
│ $app:wholesale_rules:cart_validation         │
│ $app:wholesale_rules:discount_config         │
├──────────────────────────────────────────────┤
│ • cart.validations.generate.run              │  → extensions/cart-checkout-validation/src/run.ts
│   blocks checkout on MOQ / case-pack breach  │
│ • cart.lines.discounts.generate.run          │  → extensions/tier-discount/src/run.ts
│   applies volume-tier % discounts            │
└──────────────────────────────────────────────┘
```

**Why this boundary:** storefront-JS validation is bypassable (direct API cart calls, checkout permutations); Shopify Plus B2B requires an expensive plan. Functions run inside Shopify's checkout pipeline — server-side, deterministic, no network dependency, no latency contribution, no bypass surface.

**Config delivery.** Functions can't read the app DB, so the admin *publishes* derived JSON snapshots into Function owner metafields (both under the `$app:wholesale_rules` namespace, `version: 1`). The metafield value is the functions' only input besides the cart itself.

**Webhooks** (`shopify.app.toml` → `app/routes/webhooks.*.tsx`):
- `app/uninstalled` + `app/scopes_update` — lifecycle bookkeeping via the `ShopLifecycle` model; install/uninstall timestamps let the app ignore **stale** uninstall/redact events arriving after a reinstall (a classic Shopify race).
- GDPR compliance topics (`customers/data_request`, `customers/redact`, `shop/redact`) — mandatory for App Store approval; the app stores **zero buyer PII**, which makes these handlers trivial by design (see `app/content/public-policy.ts`).

**Observability hook.** A web pixel + Shopify Flow trigger reports "checkout was blocked" events back to the app (`app/domain/flow-trigger.ts`, `web-pixel.server.ts`), with per-shop ingest tokens and DB-backed dedupe/rate-limit rows (`FlowTriggerDedupe`). Merchants see *that* a rule blocked someone, not just that it exists.

---

## 2. System design

**Source of truth vs published state.** PostgreSQL rows (`WholesaleRule`) are the source of truth; metafield snapshots are a *derived*, versioned projection. This split means rule edits are plain DB transactions, and publish is a separate, retryable step — a failed publish never corrupts the source, and republishing after a Functions deploy is a single action.

**Save flow** (`app/domain/rule-service.server.ts`):

1. **Invariant validation** (`rule-schema.ts`) — status machine, GID regex checks, tier ordering, and the cross-rule overlap policy (below). Errors are typed codes (`RuleErrorCode`), not strings.
2. **Per-shop lock + transaction** — `lockShop(tx, shop)` serializes writes per shop so concurrent edits can't interleave (`shop-lock.server.ts`).
3. **Optimistic concurrency** — `updatedAt` doubles as the version token; strictly monotonic (guaranteed distinct even under same-millisecond clocks). A stale token → `CONCURRENT_MODIFICATION`, the edit is rejected, not silently applied.
4. **Publish** — derived snapshots via `metafieldsSet`, both metafields in one mutation (`SetAllMetafields`).

**Publish outcome model** — the part most apps get wrong. Three outcomes, not two:
- confirmed — Shopify applied the snapshot;
- `PUBLISH_FAILED` — explicit error, rule change rolled back;
- `PUBLISH_UNCONFIRMED` — Shopify didn't confirm but **the rule change is kept**, surfaced honestly to the merchant, and the stored metafields are **read back** and compared against the derived snapshot (`verify...` in `rule-service.server.ts`) so the app knows whether checkout actually reflects the edit. Never pretend an ambiguous write succeeded.

**Overlap policy (correctness by construction).** Two active rules can't claim the same cart line: a variant rule under a product that already has an active product rule is rejected at **save time** (`ACTIVE_TARGET_OVERLAP`, `rule-schema.ts`). Because the invariant holds in the DB, the Functions can use simple first-match semantics and stay small enough for Shopify's function instruction budget.

**Deploy safety.** Snapshots published before a given release may lack newer fields (e.g. `moq`/`casePackMultiple` in `discount_config`); the functions treat missing fields as "tier-only behavior" rather than failing — so shipping a new function version **never drops live discounts** before shops republish (`orderQuantityIsAllowed`, `run.ts`).

**Failure containment.** Any malformed metafield payload → `EMPTY_DISCOUNT` / no validation ops. Checkout never crashes because of this app; worst case it under-enforces.

---

## 3. Data structures & algorithms

**Rule matching** (`tier-discount/src/run.ts`, `cart-checkout-validation/src/run.ts`):
Per cart line, match against published rules — exact variant GID match first, then product GID match. Since active overlaps are rejected at save time, at most one rule matches per line, so a linear scan with `find` is correct and deterministic. O(lines × rules) is fine at checkout scale (rules per shop are tens, not thousands); if it ever mattered, the same array converts to a GID→rule map with no semantic change.

**Quantity gate** (`orderQuantityIsAllowed`):
```
allowed ⇔ quantity ≥ moq  AND  quantity % casePackMultiple === 0
```
with the meta-invariant `moq % casePackMultiple === 0` enforced at save time (`MOQ_INCOMPATIBLE_WITH_CASE_PACK`) — otherwise no quantity could ever satisfy both. Defensive re-checks (safe integers, ≥1) run again inside the function since metafield payloads are semi-trusted input.

**Tier selection** (`selectEligibleTier`) — pure function, linear scan:
filter tiers to those with `quantity ≥ minQuantity`, then pick **highest percentage**, tie-broken by higher `minQuantity`. Defensive filtering skips malformed tiers (non-integer, percentage out of (0,100]) instead of throwing — a corrupt tier degrades to "no discount", never to a broken checkout.

**Snapshot derivation** (`deriveValidationConfig` / `deriveDiscountConfig`, `rule-schema.ts`):
active rules only (drafts/disabled never reach checkout), deterministic serialization, explicit size guard (`SNAPSHOT_TOO_LARGE`) against Shopify's metafield value limit.

**Cart simulation** (`app/domain/cart-simulation.ts`) — the trick worth noting: the admin's "Test a cart" preview does **not** re-implement checkout logic. It feeds a fake cart into the *same* `run()` functions that compile to the deployed Wasm, with the *same* derived config payloads. Buyer-facing messages therefore match checkout **word for word**, and preview/checkout can never drift apart. Pure, client-side, no DB/network.

**Flow ingest dedupe** (`FlowTriggerDedupe`): short-lived rows keyed by event id with `expiresAt` + composite indexes `(shop, createdAt)` — dedupe and rate limiting without unbounded growth; expired rows are cheap to prune.

---

## Where to look first

| Topic | File |
|---|---|
| Save / publish / concurrency | `app/domain/rule-service.server.ts` |
| Invariants & snapshot derivation | `app/domain/rule-schema.ts` |
| Checkout blocking algorithm | `extensions/cart-checkout-validation/src/run.ts` |
| Tier discount algorithm | `extensions/tier-discount/src/run.ts` |
| Preview = same code as checkout | `app/domain/cart-simulation.ts` |
| Data model | `prisma/schema.prisma` |
| Tests (58 files) | `test/`, `extensions/*/src/*.test.ts` |

— Nguyễn Hoàng Nhân (HOANGNHAN / Withly)
