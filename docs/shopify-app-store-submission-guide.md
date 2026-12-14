# Shopify App Store submission guide

How to submit **Withly Cart Rules**, following the same form sections used for Withly Inbox. Listing sentences are in `docs/app-store-listing.md`. Deploy steps are in `docs/deployment.md`.

There is no staging environment. `shopify.app.toml` is the production app (`https://withly-cart-rules.withly.org`, client id `abae854572a905c71b32e09d1d06ede9`). Release it with `shopify app deploy --config shopify.app.toml --allow-updates`. Local development uses `shopify app config link --config dev` and leaves `shopify.app.dev.toml` and the API secret uncommitted.

## Form sections

### 1. Primary category

Choose the category that matches checkout quantity rules. Recommended: **Orders and shipping**. Use Store management only as a secondary category if the form offers it. Confirm the labels in the live picker: https://shopify.dev/docs/apps/launch/app-store-review/app-listing-categories

### 2. App introduction (max 100 characters)

Use the introduction in `docs/app-store-listing.md`. No pricing words, no keyword stuffing.

### 3. App details (max 500 characters)

Use the details in `docs/app-store-listing.md`. No links, no formatting, no statistics, and no pricing words (`free`, `plan`, `price`, `$`). Say that quantity is per cart line and that the app does not replace Shopify B2B.

### 4. Features (3–5, max 80 characters each)

Use the five features in `docs/app-store-listing.md`. Plain merchant language. Do not mention WebAssembly, metafields, or advisory locks.

### 5. Demo store URL

Optional. Create a development store you control, install the production or review app, add one product with a known rule, and link `https://<store>.myshopify.com`. Do not link a store you do not own.

### 6. Feature media

Optional public video, at most 3 minutes, 1600×900. Upload to YouTube as **Unlisted**, comments off, audience "Not made for kids", embedding allowed. Embed URL: `https://www.youtube.com/embed/VIDEO_ID`. If Error 153 persists, re-upload with embedding enabled before the video is published, or use `https://www.youtube-nocookie.com/embed/VIDEO_ID`.

### 7. App icon

Required: 1200×1200 PNG or JPEG. No Shopify logo, no screenshot, no pricing.

### 8. Screenshots

At least three desktop screenshots of the real UI. Alt text required, max 64 characters. Crop out the browser address bar, tabs, bookmarks, and desktop. Crop out the Shopify admin sidebar and wordmark. The script is in `docs/app-store-listing.md`.

### 9. Pricing

Recommended: one **Free** plan, internal handle `free`, display name within 18 characters.

There is no billing module in this app. Display names therefore have nothing in code to match. If you add a paid plan later, the Partner display name must match the Billing API plan name exactly, and external billing stays unchecked unless Shopify has approved an exception.

### 10. App card subtitle (max 62 characters)

Use the subtitle in `docs/app-store-listing.md`. It must be a sentence.

### 11. Search terms (1–5, max 20 characters each)

Use the terms in `docs/app-store-listing.md`. Do not include "Shopify".

### 12. Install requirements

Select **My app doesn't require a sales channel**. There is no theme app extension and no POS integration.

### 13. App testing information

- Test account: **My app doesn't require an account to use it.** Reviewers install through Shopify OAuth.
- Screencast: required, about 3–8 minutes, English narration or English subtitles. Direct URL (YouTube unlisted or Loom), not the embed URL. Script in `docs/app-store-listing.md`. Show add to cart succeeding, then the checkout message. Do not expect the product page to display the minimum-quantity error.
- Testing instructions: numbered steps from `docs/app-store-listing.md`, under 2800 characters.

### 14. Protected customer data

Select **My app won't use customer data**. Scopes are `read_products`, `read_validations`, `write_validations`, and `write_discounts`. There is no `read_customers` scope and no Customer API use.

The app stores the Shopify session, including optional staff fields Shopify puts on that session. It does not store buyer profiles. `customers/data_request` and `customers/redact` are acknowledged and do not return buyer data.

### 15. App capabilities

Select **Embedded**. Do not select Online Store, POS, Payment, or Sales channel.

### 16. Automated checks

Run these on the deployed production URL. They expire after 30 days, so run them last:

1. Authenticates immediately after install.
2. Redirects to the app UI after authentication.
3. Provides the mandatory compliance webhooks.
4. Verifies webhooks with HMAC.
5. Uses a valid TLS certificate.

## Compliance webhooks

This app uses one route per topic, matching Withly Profit:

| Topic | Route |
|---|---|
| `app/uninstalled` | `/webhooks/app/uninstalled` |
| `app/scopes_update` | `/webhooks/app/scopes_update` |
| `customers/data_request` | `/webhooks/customers/data_request` |
| `customers/redact` | `/webhooks/customers/redact` |
| `shop/redact` | `/webhooks/shop/redact` |

There is no separate GDPR retry worker. Shopify retries a non-2xx response. A delayed uninstall does not delete a newer install. `shop/redact` skips a shop that reinstalled.

## Common rejection causes

- Browser chrome or the Shopify wordmark left in screenshots.
- Pricing words in the introduction, details, or features.
- A privacy URL that requires login. Use `/legal/privacy`.
- Declaring languages the UI does not ship. This UI is English only.
- Claiming statistics, "unbypassable" checkout, or a performance number that was not measured.

## Pre-submission checklist

### Code

- [ ] `shopify.app.toml` `client_id` is `abae854572a905c71b32e09d1d06ede9`, and `automatically_update_urls_on_dev` is `false`.
- [ ] The production release used `shopify app deploy --config shopify.app.toml --allow-updates`.
- [ ] Embedded routes export `ErrorBoundary` and `headers`.
- [ ] Admin routes call `authenticate.admin`. Webhook routes call `authenticate.webhook`.
- [ ] Scopes in the host `SCOPES` variable match the production TOML.
- [ ] TLS certificate is valid on the production host.
- [ ] Automated checks above passed on that host.

### Listing

- [ ] Introduction, details, features, subtitle, and search terms pasted from `docs/app-store-listing.md`.
- [ ] Icon is 1200×1200 and contains no Shopify trademark.
- [ ] At least three screenshots, cropped, with alt text.
- [ ] English screencast URL opens for a reviewer.
- [ ] Pricing section is Free, or Billing API evidence exists for a paid plan.
- [ ] Privacy, FAQ, and support URLs return HTTP 200 without a Shopify session.
- [ ] Emergency contact is saved in the Partner Dashboard.
- [ ] Protected customer data is declared as not used.

### After approval

- [ ] Set App Store visibility to fully visible when you intend merchants to find it.
- [ ] Watch `support@withly.org` for reviewer questions.
