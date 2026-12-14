import type {ActionFunctionArgs, LoaderFunctionArgs} from "react-router";
import {createHmac} from "node:crypto";
import {beforeEach, describe, expect, it, vi} from "vitest";

const ingestCheckoutBlocked = vi.fn();
const pruneExpiredDedupe = vi.fn();

vi.mock("../../app/domain/flow-trigger.server", () => ({
  ingestCheckoutBlocked: (...args: unknown[]) => ingestCheckoutBlocked(...args),
  pruneExpiredDedupe: (...args: unknown[]) => pruneExpiredDedupe(...args),
}));

import {action, loader} from "../../app/routes/api.flow.checkout-blocked";
import {
  canonicalIngestString,
  isTimestampFresh,
  looksLikeCartRuleBlock,
  parseIngestBody,
  signIngestCanonical,
  signaturesMatch,
} from "../../app/domain/flow-trigger";

function request(method: string, body?: unknown, headers?: Record<string, string>) {
  return new Request("https://example.com/api/flow/checkout-blocked", {
    method,
    headers: {"content-type": "application/json", ...headers},
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function actionArgs(method: string, body?: unknown, headers?: Record<string, string>): ActionFunctionArgs {
  return {
    request: request(method, body, headers),
    params: {},
    context: {get: vi.fn(), set: vi.fn()},
  } as unknown as ActionFunctionArgs;
}

function loaderArgs(method: string, headers?: Record<string, string>): LoaderFunctionArgs {
  return {
    request: request(method, undefined, headers),
    params: {},
    context: {get: vi.fn(), set: vi.fn()},
  } as unknown as LoaderFunctionArgs;
}

function expectCors(response: Response) {
  expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
  expect(response.headers.get("Access-Control-Allow-Methods")).toBe("POST, OPTIONS");
  expect(response.headers.get("Access-Control-Allow-Headers")).toBe(
    "content-type, x-wcr-signature, x-wcr-timestamp",
  );
}

describe("flow ingest route", () => {
  beforeEach(() => {
    ingestCheckoutBlocked.mockReset();
    pruneExpiredDedupe.mockReset();
  });

  it("answers OPTIONS on the loader with 204 (React Router sends preflight there, not to the action)", async () => {
    const options = await loader(
      loaderArgs("OPTIONS", {
        Origin: "https://withly-production-test-store.myshopify.com",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type, x-wcr-signature, x-wcr-timestamp",
      }),
    );
    expect(options.status).toBe(204);
    expect(await options.text()).toBe("");
    expectCors(options);

    const get = await loader(loaderArgs("GET"));
    expect(get.status).toBe(405);
    expectCors(get);
    expect(await get.json()).toEqual({error: "method_not_allowed"});

    // Belt-and-suspenders if a runtime ever routes OPTIONS to the action.
    const actionOptions = await action(actionArgs("OPTIONS"));
    expect(actionOptions.status).toBe(204);
    expectCors(actionOptions);
  });

  it("returns 401 without leaking whether the shop exists, with CORS on the POST response", async () => {
    ingestCheckoutBlocked.mockResolvedValue({status: 401, reason: "unauthorized"});
    const response = await action(
      actionArgs("POST", {shop: "missing.myshopify.com"}, {"x-wcr-signature": "00"}),
    );
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({error: "unauthorized"});
    expectCors(response);
    expect(pruneExpiredDedupe).not.toHaveBeenCalled();
  });

  it("returns 200 for a forwarded event and prunes expired dedupe rows", async () => {
    ingestCheckoutBlocked.mockResolvedValue({status: 200, reason: "forwarded"});
    const response = await action(
      actionArgs("POST", {shop: "withly-dev-store.myshopify.com"}, {"x-wcr-signature": "ab"}),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ok: true, status: "forwarded"});
    expectCors(response);
    expect(pruneExpiredDedupe).toHaveBeenCalledTimes(1);
  });

  it("ignores unrelated alerts with 204 and rate-limits with 429", async () => {
    ingestCheckoutBlocked.mockResolvedValue({status: 204, reason: "ignored"});
    const ignored = await action(
      actionArgs("POST", {shop: "withly-dev-store.myshopify.com"}, {"x-wcr-signature": "ab"}),
    );
    expect(ignored.status).toBe(204);
    expectCors(ignored);

    ingestCheckoutBlocked.mockResolvedValue({status: 429, reason: "rate_limited"});
    const limited = await action(
      actionArgs("POST", {shop: "withly-dev-store.myshopify.com"}, {"x-wcr-signature": "ab"}),
    );
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBe("60");
    expectCors(limited);
  });
});

describe("sandboxed pixel payload is accepted by ingest verification", () => {
  // Mirrors extensions/checkout-blocked-pixel/src/index.ts so a signed pixel POST
  // will pass HMAC + timestamp checks after the CORS preflight succeeds.
  it("signs the same canonical string the server verifies, and the checkout block message is recognized", async () => {
    const token = "a".repeat(64);
    const timestamp = String(Date.now());
    const shop = "withly-production-test-store.myshopify.com";
    const message = "Clay Purifying Mask requires a minimum quantity of 3.";
    const target = "";
    const quantity = "";
    const payload = {
      shop,
      alertType: "CHECKOUT_ERROR",
      message,
      target,
      quantity,
      timestamp,
    };
    const canonical = [timestamp, shop, payload.alertType, message, target, payload.quantity].join(".");
    expect(
      canonicalIngestString({
        timestamp,
        shop,
        alertType: payload.alertType,
        message,
        target,
        quantity,
      }),
    ).toBe(canonical);

    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(token),
      {name: "HMAC", hash: "SHA-256"},
      false,
      ["sign"],
    );
    const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(canonical));
    const pixelHex = [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
    expect(pixelHex).toBe(createHmac("sha256", token).update(canonical).digest("hex"));

    const parsed = parseIngestBody(payload);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.canonical).toBe(canonical);
    expect(signaturesMatch(signIngestCanonical(token, parsed.canonical), pixelHex)).toBe(true);
    expect(isTimestampFresh(parsed.parsed.timestamp, Date.now())).toBe(true);
    expect(looksLikeCartRuleBlock(message)).toBe(true);
  });
});
