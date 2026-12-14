# Withly Cart Rules Contract Specification

## 1. Overview & Ownership Model

The `Withly Cart Rules` app provides wholesale ordering restrictions (Minimum Order Quantity and Case-Pack Multiples) and quantity-tier discounts via server-side Shopify Functions.

### Configuration Ownership Boundary

```text
Embedded Admin (Shopify App)
  │
  ├─ 1. Persists canonical WholesaleRule records in local SQLite / Prisma
  ├─ 2. Validates invariants, bounds, and overlap at save-time
  └─ 3. Atomic Publish Action
        ├─ Derives Validation Snapshot (Versioned)
        │    └─ Written to Validation Function owner metafield:
        │       Namespace: "$app:wholesale_rules", Key: "cart_validation"
        └─ Derives Discount Snapshot (Versioned)
             └─ Written to Discount Function owner metafield:
                Namespace: "$app:wholesale_rules", Key: "discount_config"
```

- **Admin Layer**: Sole owner of the canonical rule record, draft/active/disabled states, merchant UI, and save-time validation.
- **Enforcement Layer (Shopify Functions)**: Both `cart-checkout-validation` and `tier-discount` functions read their dedicated pre-compiled, versioned snapshots from their function owner metafields.
- **Zero Runtime Network Dependency**: Functions execute deterministically on WebAssembly within strict resource limits without external HTTP/GraphQL fetches.

---

## 2. Rule Invariants & Semantics

Every rule must satisfy all invariants before being saved or published:

1. **Target**:
   - Exactly one product (`targetType: "product"`) or variant (`targetType: "variant"`).
   - Valid Shopify GID format (`targetId: "gid://shopify/Product/..."`).
   - If targeting a variant, `productId` must be provided to evaluate product/variant overlap.

2. **MOQ & Case-Pack Multiples**:
   - Both `moq` and `casePackMultiple` must be positive integers (`>= 1`).
   - Invariant: `moq >= casePackMultiple` and `moq % casePackMultiple === 0`.
   - Ordering less than MOQ or not in multiples of case-pack is blocked at cart and checkout.

3. **Discount Tiers**:
   - `minQuantity`: Positive integer, `minQuantity >= moq`, and `minQuantity % casePackMultiple === 0`.
   - `percentage`: Number in range `(0, 100]`.
   - Ordered: `minQuantity[i] > minQuantity[i-1]` (strictly increasing quantity).
   - Monotonic: `percentage[i] > percentage[i-1]` (higher quantity yields higher percentage).
   - A tier applies only when the line quantity also meets MOQ and the case-pack multiple. A quantity validation would block receives no discount line.

4. **Active Target Overlap & Precedence**:
   - **No Implicit Precedence**: Overlapping active rules are rejected.
   - If an active rule targets Product `P`, no other active rule may target Variant `V` belonging to `P`.
   - Duplicate active rules on the same target are rejected.
   - Inactive rules (`draft` or `disabled`) do not trigger overlap rejections.

5. **Lifecycle States**:
   - `draft`: Work-in-progress; never included in published Function snapshots.
   - `active`: Enforced in cart/checkout validation and discount calculations.
   - `disabled`: Retained in admin for merchant record; excluded from Function execution.

---

## 3. Data Shapes

### Canonical Rule Schema (`WholesaleRule`)

```json
{
  "id": "rule-prod-001",
  "title": "Bulk Widget Product Rule",
  "status": "active",
  "targetType": "product",
  "targetId": "gid://shopify/Product/1001",
  "moq": 12,
  "casePackMultiple": 6,
  "discountTiers": [
    { "minQuantity": 12, "percentage": 5 },
    { "minQuantity": 24, "percentage": 10 },
    { "minQuantity": 48, "percentage": 15 }
  ],
  "createdAt": "2026-10-07T10:00:00.000Z",
  "updatedAt": "2026-10-07T10:00:00.000Z"
}
```

### Derived Validation Snapshot (`ValidationFunctionConfig`)

Persisted to Function Owner Metafield (`$app:wholesale_rules:cart_validation`):

```json
{
  "version": 1,
  "rules": [
    {
      "id": "rule-prod-001",
      "targetType": "product",
      "targetId": "gid://shopify/Product/1001",
      "moq": 12,
      "casePackMultiple": 6
    }
  ]
}
```

### Derived Discount Snapshot (`DiscountFunctionConfig`)

Persisted to Function Owner Metafield (`$app:wholesale_rules:discount_config`):

```json
{
  "version": 1,
  "rules": [
    {
      "id": "rule-prod-001",
      "targetType": "product",
      "targetId": "gid://shopify/Product/1001",
      "moq": 12,
      "casePackMultiple": 6,
      "discountTiers": [
        { "minQuantity": 12, "percentage": 5 },
        { "minQuantity": 24, "percentage": 10 },
        { "minQuantity": 48, "percentage": 15 }
      ]
    }
  ]
}
```

`moq` and `casePackMultiple` match the validation snapshot for the same rule. The discount function applies a tier only when the line quantity is at least the MOQ and a multiple of the case pack. Both fields count toward the existing 10,000-byte metafield limit; they do not raise it. Snapshots published before these fields existed omit them, and the discount function keeps the previous tier-only behavior until the shop republishes.

---

## 4. Explicit Non-Goals & Scope Exclusions

- **No Checkout UI Extension**: The app operates exclusively via standard Cart and Checkout Validation Function APIs; no Shopify Plus checkout UI extension is generated.
- **No Customer PII / Segmentation**: Does not inspect customer names, addresses, emails, or company segments.
- **No Complex Stacking**: Evaluates highest matching tier for the target; no stacking with custom discount codes outside standard Shopify Function discount combination settings.
- **No Collections / Markets**: Rules strictly bind to discrete product or variant GIDs.
