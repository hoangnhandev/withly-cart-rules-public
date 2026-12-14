# Shopify App Store listing

Submission copy for **Withly Cart Rules**. Character counts were checked against the limits in the Withly Inbox submission guide. Pricing words stay out of the introduction, details, and features.

## Naming

| Field | Value |
|---|---|
| App name | **Withly Cart Rules** |
| Handle | `withly-cart-rules` |
| Publisher | **Withly** |
| Provider | Nguyễn Hoàng Nhân, Vietnam |
| Support email | `support@withly.org` |
| Name length | 18 characters, under Shopify's 30-character recommendation |

Use **Withly Cart Rules** in the Partner Dashboard, `shopify.app.toml`, the listing, the embedded admin, and the legal pages.

## Listing copy

### App card subtitle (61 / 62)

Require case packs and minimums, then discount larger orders.

### App introduction (87 / 100)

Set a minimum quantity and case pack, then discount larger line quantities at checkout.

### App details (467 / 500)

Partial case orders are easy to miss when only the storefront cart is checked. Withly Cart Rules blocks a cart line below the minimum quantity or not an exact case-pack multiple, using Shopify checkout validation. A line that reaches a configured quantity tier receives the highest matching percentage discount. Rules apply to every buyer with that product or variant. Quantity is counted on each cart line, and the app does not segment buyers or replace Shopify B2B.

### Features (5, each under 80)

1. Block checkout when a line is below the minimum order quantity. (63)
2. Require each cart line to be an exact multiple of the case pack. (64)
3. Apply the highest quantity-tier percentage discount on a qualifying line. (73)
4. Keep one active rule on a product or on one of its variants. (60)
5. Publish checkout validation and the volume discount from the same rules. (72)

### Search terms (max 20 characters each)

- minimum order
- case pack
- volume discount
- wholesale
- checkout rules

Do not add the word Shopify, competitor names, or more than one idea per term.

## Classification

| Field | Recommended selection |
|---|---|
| Primary language | English |
| Supported UI languages | English only |
| Primary category | Orders and shipping |
| Secondary category | Store management, if the form allows it |
| Sales channel requirement | Online Store is not required |
| App type | Embedded public app |

Confirm the live category labels in the submission form. The app has no theme app extension and does not edit theme assets.

## Pricing

Recommended submission choice: **Free**, with no plan tiers.

This repository does not call the Shopify Billing API. If the app will charge merchants, add Shopify App Pricing or the Billing API and prove approve, decline, and reinstall before submission. Leave "charge outside the Shopify Billing API" unchecked.

## Listing media

### App icon

- 1200 x 1200 px PNG or JPEG, square corners, safe padding.
- No text, screenshots, pricing, statistics, testimonials, or Shopify trademarks.
- Direction: dark slate background with a simple case-and-checkmark mark.

### Screenshots

Create at least three unique screenshots of the real admin UI. Crop out browser chrome, the desktop, and the Shopify admin sidebar and wordmark. Alt text max 64 characters. No pricing, statistics, or testimonials in the image.

1. Home — **Checkout sync and setup status** — Show the home dashboard after a rule is active.
2. Rule editor — **Minimum, case pack, and tiers** — Show one product rule with a valid minimum and two tiers.
3. Rules list — **Active rules for the shop** — Show the rules table with one active rule.
4. Blocked checkout — **Checkout stops a short line** — Show the native checkout error for a line below the minimum. Crop to the error, not the browser.
5. Discounted line — **A qualifying line is discounted** — Show the native line discount for a quantity that meets a tier.

Suggested alt text:

- Home screen showing checkout rule sync status
- Rule editor with minimum quantity and discount tiers
- List of active wholesale rules for the shop
- Checkout error for a line below the minimum
- Checkout line with a quantity tier discount

### Screencast

English narration or English subtitles, about 3–8 minutes, uploaded unlisted. Cover:

1. Install from a Shopify-owned surface and land in the embedded home.
2. Create a product rule: minimum 4, case pack 2, 10% at 4 and 15% at 6.
3. Add quantity 1 to the cart. The product page accepts it. At checkout, Shopify shows one message naming the product and the minimum. Quantity 5 is also blocked at checkout. Quantity 4 is discounted at 10%. Quantity 6 is discounted at 15%.
4. Disable or delete the rule and show checkout without that block or discount.
5. Open FAQ, privacy, and terms from the footer.

Feature media, if used, is a separate public video of at most 3 minutes. YouTube embed notes are in `docs/shopify-app-store-submission-guide.md`.

## Public URLs

| Field | URL | Status |
|---|---|---|
| Production app | `https://withly-cart-rules.withly.org` | Production host. There is no staging app. |
| In-app FAQ | `https://withly-cart-rules.withly.org/legal/faq` | Served by the production app. |
| In-app privacy | `https://withly-cart-rules.withly.org/legal/privacy` | Served by the production app. |
| In-app terms | `https://withly-cart-rules.withly.org/legal/terms` | Served by the production app. |
| Marketing FAQ | `https://withly.org/en/apps/withly-cart-rules/faq` | Same path pattern as the other Withly apps. Publish before using it on the listing. |
| Marketing privacy | `https://withly.org/en/apps/withly-cart-rules/privacy` | Publish before using it on the listing. |
| Marketing terms | `https://withly.org/en/apps/withly-cart-rules/terms` | Publish before using it on the listing. |
| Support | `support@withly.org` | Confirm the inbox is monitored. |
| Emergency contact | Partner Dashboard only | Add a monitored email and phone. Do not store them in this repository. |

Until the withly.org pages return HTTP 200, put the in-app URLs in the listing. The embedded footer links to the in-app routes.

## Reviewer instructions

Paste into the testing-instructions field (keep under 2800 characters):

1. Install the app on a development store from the review link. The install does not ask for a shop domain.
2. Open the app in Shopify Admin. Confirm Home loads inside the admin.
3. Create a product rule: minimum quantity 4, case pack 2, 10% from quantity 4, 15% from quantity 6. Activate it.
4. Add that product with quantity 1. Add to cart succeeds. Open checkout. Shopify shows one message naming the product, such as "Product requires a minimum quantity of 4." Quantity 5 is blocked at checkout. Quantity 4 receives 10%. Quantity 6 receives 15%. The product page does not need to show the error.
5. Put the same variant on two cart lines. Each line is checked on its own quantity.
6. Disable the rule and confirm checkout no longer blocks or discounts that line.
7. Open FAQ, Privacy, and Terms from the app footer. Each page loads without signing in again.

The app has no separate merchant login. Select "My app doesn't require an account to use it."

## What this copy does not claim

- The app does not claim checkout is unbypassable.
- Quantity is per cart line.
- There is no buyer or company segmentation, and the app does not replace Shopify B2B.
- The database and Shopify are reconciled with a per-shop lock and a metafield readback. They are not one distributed transaction.
- No performance number is stated. Function instruction budgets were not measured in this change.
