export const APP_NAME = "Withly Cart Rules";
export const SUPPORT_EMAIL = "support@withly.org";
export const PROVIDER_LINE = "Nguyễn Hoàng Nhân, Vietnam";
export const POLICY_EFFECTIVE_DATE = "November 26, 2026";

/** Privacy wording for the internal Telegram install/uninstall notifications. */
export const TELEGRAM_PRIVACY_DISCLOSURE =
  "Install and uninstall notifications are sent to the operator through Telegram, used only internally. Each notification contains the shop domain, the shop name, and the Shopify plan. No buyer data is ever sent to Telegram.";
/** Privacy wording for the checkout-blocked web pixel and Flow trigger. */
export const FLOW_PIXEL_PRIVACY_DISCLOSURE =
  "A storefront web pixel may send a checkout-blocked alert to the app so a Shopify Flow workflow can start. That alert contains the shop domain, the Cart Rule id and name when they can be matched, a product or variant id, the quantity attempted if it is known, the checkout alert type, and the buyer-facing block message. It does not contain buyer names, emails, phone numbers, addresses, payment details, or order contents. The pixel follows the shop's customer privacy settings, so some blocked checkouts may not be reported.";
/** Terms wording for Shopify's web pixel / customer events role. */
export const FLOW_PIXEL_SUBPROCESSOR_DISCLOSURE =
  "Shopify also processes a storefront web pixel and the Admin API call that starts a Shopify Flow workflow when a checkout is blocked by a Cart Rule. The pixel payload is limited to rule and product data and the block message; no buyer personal data is sent.";

/** Terms/DPA wording for Telegram as a subprocessor. */
export const TELEGRAM_SUBPROCESSOR_DISCLOSURE =
  "Telegram is an authorized subprocessor for internal install and uninstall notifications to the operator. The data sent to Telegram is the shop domain, the shop name, and the Shopify plan. No buyer data is ever sent to Telegram.";

/** In-app copies. Listing pages on withly.org are published separately by the operator. */
export const PUBLIC_ROUTES = {
  faq: "/legal/faq",
  privacy: "/legal/privacy",
  terms: "/legal/terms",
  health: "/api/healthcheck",
} as const;

/** Same path pattern as Withly Profit and Withly Inbox. Not live until the operator publishes them. */
export const WITHLY_SITE_ROUTES = {
  faq: "https://withly.org/en/apps/withly-cart-rules/faq",
  privacy: "https://withly.org/en/apps/withly-cart-rules/privacy",
  terms: "https://withly.org/en/apps/withly-cart-rules/terms",
} as const;

export interface PolicySection {
  heading: string;
  paragraphs: string[];
  items?: string[];
}

export function configuredSupportEmail(): string {
  const value = process.env.PUBLIC_SUPPORT_EMAIL?.trim();
  return value || SUPPORT_EMAIL;
}

function contactSentence(supportEmail: string | null): string {
  if (supportEmail) {
    return `Contact ${supportEmail} for privacy or support requests.`;
  }
  return "Contact the support email published on the Shopify App Store listing for privacy or support requests.";
}

export function privacySections(supportEmail: string | null): PolicySection[] {
  return [
    {
      heading: "Who operates this app",
      paragraphs: [
        `${APP_NAME} is an embedded Shopify application that enforces minimum order quantities, case-pack multiples, and quantity-tier percentage discounts at Shopify checkout.`,
        "The legal entity that operates the app is the developer named on its Shopify App Store listing.",
        contactSentence(supportEmail),
      ],
    },
    {
      heading: "Data the app stores",
      paragraphs: [
        "The app stores merchant configuration and the Shopify session required to call the Admin API. It does not store buyer names, buyer emails, phone numbers, shipping or billing addresses, payment details, or order contents.",
      ],
      items: [
        "Shop domain, used to isolate each merchant's records.",
        "Offline and online sessions: access token, optional refresh token, and optional staff fields Shopify includes in the session (staff id, first name, last name, email, locale, account-owner, collaborator, and email-verified flags).",
        "Wholesale rules: title, status, product or variant id, parent product id for a variant rule, minimum order quantity, case-pack multiple, and discount tiers.",
        "Shopify Function owner ids for the checkout validation and automatic discount created for the shop.",
        "Onboarding state: whether the setup guide was dismissed, which rule was marked as tested, a configuration fingerprint, and the confirmation time.",
        "Flow trigger settings: a shop-scoped ingest token, the Shopify web pixel id, and the ingest URL used by the checkout-blocked pixel.",
        "Short-lived Flow dedupe records: a hash of the shop, rule, product, message, and time window, kept only long enough to ignore repeated alerts from the same checkout.",
      ],
    },
    {
      heading: "Checkout execution",
      paragraphs: [
        "Minimum quantities, case packs, and tier discounts run inside Shopify Functions on Shopify's checkout. The function input is cart line quantity and product or variant ids, plus the configuration metafield published by this app. The app server does not receive the cart, and enforcement does not depend on the app server being reachable during checkout.",
        "Quantity is evaluated per cart line. The app does not add quantities together across lines, variants, or the whole cart, and it does not segment buyers.",
        FLOW_PIXEL_PRIVACY_DISCLOSURE,
      ],
    },
    {
      heading: "Retention and deletion",
      paragraphs: [
        "Configuration and sessions are kept while the app is installed.",
        "When Shopify sends the app/uninstalled webhook, the app deletes that shop's sessions, rules, function bindings, onboarding state, Flow trigger settings, and Flow dedupe records. A delayed uninstall webhook does not delete a newer install.",
        "About 48 hours after uninstall, Shopify sends shop/redact. The app deletes any remaining shop data unless the merchant reinstalled.",
        "customers/data_request and customers/redact are acknowledged. The app has no buyer profile to return or delete for those topics.",
        "Database backups, if the operator enables them, follow the retention period configured for the production database. That period is set by the operator and is not stored in this repository.",
      ],
    },
    {
      heading: "Processors",
      paragraphs: [
        "Shopify processes OAuth, the Admin API, checkout function execution, the storefront web pixel, and Flow trigger delivery.",
        "The app stores its database in the PostgreSQL instance configured for the deployment. The operator chooses that host.",
        "Support chat, when enabled, is provided by Crisp. The data sent to Crisp is the shop domain, the app name, and whatever the merchant types in the chat.",
        TELEGRAM_PRIVACY_DISCLOSURE,
      ],
    },
    {
      heading: "Security",
      paragraphs: [
        "Database queries for merchant data include the shop domain from the authenticated Shopify session.",
        "Application logs redact access tokens, refresh tokens, and secret-shaped values before they are written.",
      ],
    },
  ];
}

export function supportSections(supportEmail: string | null): PolicySection[] {
  return [
    {
      heading: "What the app does",
      paragraphs: [
        `${APP_NAME} lets a merchant attach a minimum order quantity and a case-pack multiple to a product or a variant, and optionally add percentage discounts that increase with line quantity.`,
        "Adding a short quantity to the cart is allowed. Checkout blocks that line when its quantity is below the minimum or is not a multiple of the case pack, and names the product in the message. A line that qualifies receives the highest configured percentage for that quantity.",
        "Rules apply to every buyer who has the targeted product or variant in the cart. The app does not replace Shopify B2B, customer tags, or company-specific price lists.",
      ],
    },
    {
      heading: "How quantity is counted",
      paragraphs: [
        "Each cart line is checked on its own. Two lines for the same variant are not added together. A product rule and a variant rule for the same product cannot both be active.",
      ],
    },
    {
      heading: "Shopify Flow",
      paragraphs: [
        "The app can start a Shopify Flow workflow when checkout is blocked by a Cart Rule. In Shopify Flow, choose the trigger Checkout blocked by cart rule from Withly Cart Rules.",
        "The trigger payload includes the rule id and name when they can be matched, a product or variant id, the quantity attempted if it is known, and the buyer-facing block message. It does not include buyer personal data.",
        "This signal is best-effort. It uses a storefront web pixel on Shopify's checkout alert event, so it may miss a blocked checkout when a buyer declines analytics cookies or a browser blocks the pixel. Cart-page hints and checkout line messages that do not block checkout do not start this trigger.",
      ],
    },
    {
      heading: "Getting help",
      paragraphs: [
        contactSentence(supportEmail),
        "Include the shop domain and the rule title. Do not send buyer personal data; the app does not use it.",
        "If checkout does not match the rule you saved, open Home and use Sync. A rule that would make the checkout configuration larger than Shopify Functions can read is rejected and the previous checkout configuration stays in place.",
      ],
    },
  ];
}
