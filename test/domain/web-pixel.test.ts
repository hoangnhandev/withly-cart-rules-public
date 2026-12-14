import {afterEach, beforeEach, describe, expect, it} from "vitest";
import prisma from "../../app/db.server";
import {
  ensureShopWebPixel,
  graphQLErrorsFrom,
  ingestUrlFromAppUrl,
  isMissingWebPixelPayload,
  pixelSettings,
} from "../../app/domain/web-pixel.server";

describe("web pixel settings", () => {
  it("builds an https ingest URL and rejects non-https bases", () => {
    expect(ingestUrlFromAppUrl("https://cart-dev.withly.org/")).toBe(
      "https://cart-dev.withly.org/api/flow/checkout-blocked",
    );
    expect(ingestUrlFromAppUrl("http://localhost:3000")).toBeNull();
    expect(ingestUrlFromAppUrl("")).toBeNull();
    expect(ingestUrlFromAppUrl(undefined)).toBeNull();
  });

  it("includes only shop, ingest URL, and token in pixel settings", () => {
    expect(
      pixelSettings({
        shop: "withly-dev-store.myshopify.com",
        ingestUrl: "https://example.com/api/flow/checkout-blocked",
        ingestToken: "token",
      }),
    ).toEqual({
      shopDomain: "withly-dev-store.myshopify.com",
      ingestUrl: "https://example.com/api/flow/checkout-blocked",
      ingestToken: "token",
    });
  });
});

const missingPixelBody = {
  errors: {
    graphQLErrors: [
      {
        message: "No web pixel was found for this app.",
        extensions: {code: "RESOURCE_NOT_FOUND"},
      },
    ],
  },
  data: {webPixel: null},
};

describe("missing web pixel GraphQL payload", () => {
  it("recognizes RESOURCE_NOT_FOUND in both client-wrapped and raw error shapes", () => {
    expect(isMissingWebPixelPayload(missingPixelBody)).toBe(true);
    expect(
      isMissingWebPixelPayload({
        errors: [
          {message: "No web pixel was found for this app.", extensions: {code: "RESOURCE_NOT_FOUND"}},
        ],
      }),
    ).toBe(true);
    expect(isMissingWebPixelPayload({data: {webPixel: {id: "gid://shopify/WebPixel/1"}}})).toBe(false);
    expect(graphQLErrorsFrom(missingPixelBody)[0]?.extensions?.code).toBe("RESOURCE_NOT_FOUND");
  });
});

describe("ensureShopWebPixel when Admin says the pixel is missing", () => {
  const shop = "pixel-ensure-test.myshopify.com";
  const appUrl = "https://withly-cart-rules.withly.org";
  const createdId = "gid://shopify/WebPixel/4242";

  beforeEach(async () => {
    await prisma.shopFlowPixel.deleteMany({where: {shop}});
  });
  afterEach(async () => {
    await prisma.shopFlowPixel.deleteMany({where: {shop}});
  });

  function createAfterMissing(kind: "thrown" | "json") {
    const calls: string[] = [];
    const admin = {
      graphql: async (query: string) => {
        if (query.includes("query webPixel")) {
          calls.push("query");
          if (kind === "thrown") {
            const error = new Error("No web pixel was found for this app.") as Error & {body: unknown};
            error.body = missingPixelBody;
            throw error;
          }
          return {json: async () => missingPixelBody};
        }
        if (query.includes("webPixelCreate")) {
          calls.push("create");
          return {
            json: async () => ({
              data: {webPixelCreate: {userErrors: [], webPixel: {id: createdId, settings: "{}"}}},
            }),
          };
        }
        throw new Error(`unexpected graphql: ${query.slice(0, 80)}`);
      },
    };
    return {admin, calls};
  }

  it("creates the pixel after the Admin client throws RESOURCE_NOT_FOUND", async () => {
    const {admin, calls} = createAfterMissing("thrown");
    await expect(ensureShopWebPixel({shop, admin, appUrl})).resolves.toBe("created");
    expect(calls).toEqual(["query", "create"]);
    const row = await prisma.shopFlowPixel.findUnique({where: {shop}});
    expect(row?.webPixelId).toBe(createdId);
    expect(row?.ingestUrl).toBe("https://withly-cart-rules.withly.org/api/flow/checkout-blocked");
    expect(row?.ingestToken).toBeTruthy();
  });

  it("creates the pixel when the query returns RESOURCE_NOT_FOUND in the JSON body", async () => {
    const {admin, calls} = createAfterMissing("json");
    await expect(ensureShopWebPixel({shop, admin, appUrl})).resolves.toBe("created");
    expect(calls).toEqual(["query", "create"]);
    const row = await prisma.shopFlowPixel.findUnique({where: {shop}});
    expect(row?.webPixelId).toBe(createdId);
  });
});
