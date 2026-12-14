/* eslint-env node */
import { afterEach, describe, expect, it, vi } from "vitest";
import { loader } from "../../app/routes/app";

vi.mock("../../app/shopify.server", () => ({
  authenticate: {
    admin: vi.fn(async () => ({
      session: { shop: "crisp-test.myshopify.com" },
    })),
  },
}));

const originalCrispWebsiteId = process.env.CRISP_WEBSITE_ID;

function loaderArgs() {
  return {
    request: new Request("https://crisp-test.myshopify.com/app"),
    params: {},
    context: {},
  } as unknown as Parameters<typeof loader>[0];
}

describe("app layout loader", () => {
  afterEach(() => {
    if (originalCrispWebsiteId === undefined) {
      delete process.env.CRISP_WEBSITE_ID;
    } else {
      process.env.CRISP_WEBSITE_ID = originalCrispWebsiteId;
    }
  });

  it("passes a trimmed crispWebsiteId and the shop domain", async () => {
    process.env.CRISP_WEBSITE_ID = "  website-id  ";

    const data = await loader(loaderArgs());

    expect(data).toEqual({
      apiKey: process.env.SHOPIFY_API_KEY || "",
      crispWebsiteId: "website-id",
      shopDomain: "crisp-test.myshopify.com",
    });
  });

  it("passes an empty crispWebsiteId when CRISP_WEBSITE_ID is unset", async () => {
    delete process.env.CRISP_WEBSITE_ID;

    const data = await loader(loaderArgs());

    expect(data.crispWebsiteId).toBe("");
    expect(data.shopDomain).toBe("crisp-test.myshopify.com");
  });

  it("passes an empty crispWebsiteId when CRISP_WEBSITE_ID is blank", async () => {
    process.env.CRISP_WEBSITE_ID = "   ";

    const data = await loader(loaderArgs());

    expect(data.crispWebsiteId).toBe("");
  });
});
