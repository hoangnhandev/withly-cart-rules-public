import {register} from "@shopify/web-pixels-extension";
import {collectCheckoutLines} from "./lines";

const ALLOWED_ALERT_TYPES = new Set(["CHECKOUT_ERROR", "MERCHANDISE_ERROR"]);

const CHECKOUT_EVENTS = [
  "checkout_started",
  "checkout_address_info_submitted",
  "checkout_contact_info_submitted",
  "checkout_shipping_info_submitted",
] as const;

type PixelSettings = {
  shopDomain?: string;
  ingestUrl?: string;
  ingestToken?: string;
};

type PixelInit = {
  data?: {
    checkout?: unknown;
    cart?: unknown;
  };
};

register(({analytics, settings, init}) => {
  const {shopDomain, ingestUrl, ingestToken} = settings as PixelSettings;
  if (!shopDomain || !ingestUrl || !ingestToken) return;

  const boot = init as PixelInit;
  let latestCheckout: unknown = boot.data?.checkout ?? null;
  let latestCart: unknown = boot.data?.cart ?? null;

  for (const name of CHECKOUT_EVENTS) {
    analytics.subscribe(name, (event) => {
      const checkout = (event as {data?: {checkout?: unknown}}).data?.checkout;
      if (checkout) latestCheckout = checkout;
    });
  }
  analytics.subscribe("cart_viewed", (event) => {
    const cart = (event as {data?: {cart?: unknown}}).data?.cart;
    if (cart) latestCart = cart;
  });

  analytics.subscribe("alert_displayed", async (event) => {
    const alert = event.data?.alert;
    if (!alert || !ALLOWED_ALERT_TYPES.has(alert.type)) return;

    const message = typeof alert.message === "string" ? alert.message : "";
    const target = typeof alert.target === "string" ? alert.target : "";
    const value = alert.value == null ? "" : String(alert.value);
    const timestamp = String(Date.now());
    const eventCheckout = (event as {data?: {checkout?: unknown}}).data?.checkout;
    let lines: ReturnType<typeof collectCheckoutLines> = [];
    try {
      // Walk init/event objects as well: RegisterInit typings omit checkout,
      // but runtime init.data may include it, and init.data.cart.lines is the
      // usual checkout-page snapshot.
      lines = collectCheckoutLines([
        event,
        eventCheckout,
        latestCheckout,
        boot,
        boot.data?.checkout,
        latestCart,
        boot.data?.cart,
        init,
      ]);
    } catch {
      lines = [];
    }
    const payload = {
      shop: shopDomain,
      alertType: alert.type,
      message,
      target,
      quantity: value,
      timestamp,
      ...(lines.length ? {lines} : {}),
    };
    // Canonical stays timestamp.shop.alertType.message.target.quantity so an
    // older pixel remains verifiable. `lines` are matched to the shop's rule
    // on the server and travel over TLS with the signed fields.
    const canonical = [
      timestamp,
      shopDomain,
      payload.alertType,
      message,
      target,
      payload.quantity,
    ].join(".");

    let signature = "";
    try {
      signature = await hmacSha256Hex(ingestToken, canonical);
    } catch {
      return;
    }

    try {
      await fetch(ingestUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-wcr-signature": signature,
          "x-wcr-timestamp": timestamp,
        },
        body: JSON.stringify(payload),
        keepalive: true,
      });
    } catch {
      // Best-effort: a blocked or failed post must not throw in the pixel.
    }
  });
});

async function hmacSha256Hex(secret: string, text: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    {name: "HMAC", hash: "SHA-256"},
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(text));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
