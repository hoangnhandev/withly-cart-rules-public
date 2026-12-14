# Withly Cart Rules Verification Runbook & Smoke Test Protocol

## 1. Scope & System Architecture

This runbook documents the step-by-step validation protocol for the `Withly Cart Rules` Shopify embedded application on a development store (`withly-dev-store`).

The application enforces minimum order quantities (MOQ), case-pack multiples, and applies quantity-tier discounts using server-side Shopify Functions:
- **Validation**: Shopify Cart and Checkout Validation Function (`cart.validations.generate.run`)
- **Discounts**: Shopify Product Discount Function (`cart.lines.discounts.generate.run`)
- **Administration**: Embedded Shopify App (`app/`) using React Router v7, Polaris Web Components, and Prisma ORM (PostgreSQL).

> **Platform Boundary & Scope**:
> Enforces rules strictly on the server-side checkout boundary using standard Shopify Functions (`2026-01` API). It does not require Shopify Plus B2B subscriptions or Checkout UI Extensions. Any standard Shopify development store can execute both Functions.

---

## 2. Navigation, Onboarding & Manual Confirmation Flow

The app architecture separates the merchant experience into dedicated routes with a persistent onboarding checklist:
- **Home Dashboard (`/app`)**: Responsive two-column layout featuring contextual setup checklist (`SetupChecklist.tsx`) with progressive disclosure, selected rule overview summary, truthful Shopify Function checkout health status (accurately distinguishing active, disabled, mismatch, and unverified states), and exception-gated sync recovery.
- **Rules Management (`/app/rules`)**: Rules data table with status badges, MOQ/pack specs, discount tier summaries, and Edit/Disable/Delete actions.
- **Rule Editor (`/app/rules/new` and `/app/rules/:id`)**: Form interface with target product picker, invariant validation, and live tier preview.

### Onboarding 3-Step Verification Protocol:
1. **Step 1: Create your first rule**
   - Click **Create rule** $\rightarrow$ navigates to `/app/rules/new`.
   - Select product via catalog search/picker, set MOQ, Case-Pack multiple, and volume tiers.
   - Save rule $\rightarrow$ redirects to `/app/rules`.
   - Home checklist automatically marks Step 1 **Completed** and displays target product metadata.
2. **Step 2: Activate & verify checkout enforcement**
   - If created as Draft, click **Activate rule** to open editor and toggle status to `active`.
   - Save $\rightarrow$ app derives version 1 snapshot payloads and writes metafields to Shopify Function owners.
   - Home checklist marks Step 2 **Active** once local rules match live published owner metafields.
3. **Step 3: Test rule at storefront checkout & confirm**
   - Checklist dynamically generates test scenarios tailored to rule invariants (omits impossible negative tests when MOQ=1 or Pack=1).
   - Click **Open Online Store** to execute the tests on your storefront.
   - Return to Home dashboard and click **I have tested this rule at checkout**.
   - Server re-verifies that the rule is active, functions are ready, and computes a versioned SHA-256 configuration fingerprint `v1(id, targetType, targetId, productId, moq, casePackMultiple, sorted discountTiers)`.
   - Checklist displays green **Verified** badge.

### Invalidation & Manual Confirmation Limitations:
- **Manual Confirmation Boundary**: Clicking "I have tested this rule at checkout" records the merchant's manual verification proof alongside the rule's exact configuration fingerprint. It is **not** an automated synthetic checkout engine.
- **Automatic Invalidation**: Editing enforcement invariants (MOQ, Case-Pack, or Tiers) changes the SHA-256 fingerprint $\rightarrow$ Step 3 immediately reverts to **Rule modified • Test again** and requires re-confirmation.
- **Title Editing Preservation**: Updating the rule's descriptive title does not alter enforcement parameters $\rightarrow$ existing confirmation remains **Verified**.

---

## 3. End-to-End Storefront Smoke Test Protocol

### Reference Test Matrix (Validated on `withly-dev-store`)

Target Product: `The Inventory Not Tracked Snowboard` (`gid://shopify/Product/10432885424437`, Variant `52443847295285`)  
Configured Rule: `moq: 4`, `casePackMultiple: 2`, `discountTiers: [{ minQuantity: 4, percentage: 10 }, { minQuantity: 6, percentage: 15 }]`

| Step | Action / Cart State | Target Item | Quantity Ordered | Expected Result | Enforcement Mechanism |
|---|---|---|---|---|---|
| **1. Below MOQ** | Add below MOQ to cart (`/cart/add.js`) | Test Snowboard | 1 | **BLOCKED (HTTP 422)**: "Minimum order quantity for item (...) is 4 (must be in multiples of 2)." | `cart-checkout-validation` Function |
| **2. Case-Pack Multiple** | Add non-multiple to cart (`/cart/add.js`) | Test Snowboard | 5 | **BLOCKED (HTTP 422)**: "Quantity for item (...) must be ordered in multiples of 2 (minimum 4)." | `cart-checkout-validation` Function |
| **3. Tier 1 Qualification** | Add valid MOQ quantity (`/cart/add.js`) | Test Snowboard | 4 | **PASSES (HTTP 200)**: Subtotal `$3,799.80`, 10% Discount Applied (`-$379.96`, "Wholesale 10% Tier Discount") | `cart-checkout-validation` & `tier-discount` |
| **4. Tier 2 Qualification** | Update quantity (`/cart/change.js`) | Test Snowboard | 6 | **PASSES (HTTP 200)**: Subtotal `$5,699.70`, 15% Discount Applied (`-$854.94`, "Wholesale 15% Tier Discount") | `tier-discount` Function |
| **5. Native Checkout** | Navigate to `/checkout` | Test Snowboard | 6 | **PASSES**: Native Shopify Checkout displays line item discount `WHOLESALE 15% TIER DISCOUNT (-$854.94)` and subtotal `$4,844.76` | Native Shopify Checkout |
| **6. Confirmation Proof** | Confirm in Admin (`/app`) | Test Snowboard | — | Step 3 marked **Verified** with SHA-256 fingerprint in `ShopOnboarding` | Domain Service / Prisma |
| **7. Cleanup / Deletion** | Delete rule via modal on `/app/rules` | Test Snowboard | — | Rule removed; DB cleared back to 0 rules | Domain Service / Shopify Metafields |

---

## 4. Troubleshooting & Health Recovery

- **Missing Metafields / Out of Sync**:
  If Function health displays `Setup needed` or `Mismatch`, navigate to `/app` and click **Sync checkout rules**. The app will query owner nodes and publish fresh JSON snapshots.
- **Resource Title Update**:
  Click **Update resource titles** on `/app` to ensure the automatic discount node is named `Withly Cart Rules Volume Discounts` while preserving all existing IDs and settings.
