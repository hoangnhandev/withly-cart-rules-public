/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, beforeEach } from "vitest";
import prisma from "../../app/db.server";
import {
  discountOwnerTitle,
  functionConfigInSync,
  resolveDiscountOwner,
  updateFunctionOwnerTitles,
} from "../../app/domain/rule-service.server";

const shop = "test-store-discount-title.myshopify.com";
const FUNCTIONS = [{ id: "gid://shopify/ShopifyFunction/disc-own", title: "tier-discount", apiType: "product_discounts" }];

function client(opts: { createErrors: (title: string) => Array<{ field?: string[]; message: string }>; nodes?: any[] }) {
  const titles: string[] = [];
  const queries: string[] = [];
  return {
    titles,
    queries,
    graphql: async (query: string, options?: any) => {
      queries.push(query);
      if (query.includes("discountAutomaticAppCreate")) {
        const title = options.variables.automaticAppDiscount.title;
        titles.push(title);
        const userErrors = opts.createErrors(title);
        return {
          json: async () => ({
            data: {
              discountAutomaticAppCreate: userErrors.length
                ? { automaticAppDiscount: null, userErrors }
                : { automaticAppDiscount: { discountId: `gid://shopify/DiscountAutomaticNode/${titles.length}`, title }, userErrors: [] },
            },
          }),
        };
      }
      if (query.includes("discountNodes")) {
        return { json: async () => ({ data: { discountNodes: { nodes: opts.nodes ?? [] }, shopifyFunctions: { nodes: FUNCTIONS } } }) };
      }
      if (query.includes("validations")) {
        return { json: async () => ({ data: { validations: { nodes: [] }, shopifyFunctions: { nodes: FUNCTIONS } } }) };
      }
      return { json: async () => ({ data: null }) };
    },
  };
}

const TAKEN = { field: ["automaticAppDiscount", "title"], message: "Title must be unique for automatic discount." };

describe("discount owner title collisions", () => {
  beforeEach(async () => {
    await prisma.shopFunctionBinding.deleteMany({ where: { shop } });
  });

  it("numbers the title", () => {
    expect(discountOwnerTitle(0)).toBe("Withly Cart Rules Volume Discounts");
    expect(discountOwnerTitle(2)).toBe("Withly Cart Rules Volume Discounts (3)");
  });

  it("retries with a suffixed title when the base title is taken and caches the owner", async () => {
    const admin = client({ createErrors: (t) => (t === discountOwnerTitle(0) || t === discountOwnerTitle(1) ? [TAKEN] : []) });
    const result = await resolveDiscountOwner(shop, admin);
    expect(result).toEqual({ id: "gid://shopify/DiscountAutomaticNode/3" });
    expect(admin.titles).toEqual([discountOwnerTitle(0), discountOwnerTitle(1), discountOwnerTitle(2)]);
    const binding = await prisma.shopFunctionBinding.findUnique({ where: { shop } });
    expect(binding?.discountOwnerId).toBe("gid://shopify/DiscountAutomaticNode/3");
  });

  it("does not retry other user errors", async () => {
    const admin = client({ createErrors: () => [{ field: ["functionId"], message: "Function not found" }] });
    const result = await resolveDiscountOwner(shop, admin);
    expect(result.error).toBe("Function not found");
    expect(admin.titles).toHaveLength(1);
  });

  it("gives up after a bounded number of attempts", async () => {
    const admin = client({ createErrors: () => [TAKEN] });
    const result = await resolveDiscountOwner(shop, admin);
    expect(result.error).toMatch(/unique/);
    expect(admin.titles).toHaveLength(5);
    expect(await prisma.shopFunctionBinding.findUnique({ where: { shop } })).toBeNull();
  });

  it("the rename action leaves an already-branded suffixed title alone", async () => {
    const admin = client({
      createErrors: () => [],
      nodes: [
        {
          id: "gid://shopify/DiscountAutomaticNode/7",
          discount: {
            __typename: "DiscountAutomaticApp",
            title: discountOwnerTitle(1),
            appDiscountType: { functionId: FUNCTIONS[0].id },
          },
        },
      ],
    });
    const result = await updateFunctionOwnerTitles(shop, admin);
    expect(result.success).toBe(true);
    expect(admin.queries.some((q) => q.includes("discountAutomaticAppUpdate"))).toBe(false);
  });
});

describe("functionConfigInSync (gate for the checkout mirror backfill)", () => {
  const at = "2026-11-10T00:00:00.000Z";
  it("is true only when both Function owners hold the current snapshot", () => {
    expect(functionConfigInSync({ validationOwner: { kind: "matched" }, discountOwner: { kind: "matched" }, observedAt: at })).toBe(true);
    expect(functionConfigInSync({ validationOwner: { kind: "mismatch" }, discountOwner: { kind: "missing" }, observedAt: at })).toBe(false);
    expect(functionConfigInSync({ validationOwner: { kind: "matched" }, discountOwner: { kind: "unknown" }, observedAt: at })).toBe(false);
    expect(functionConfigInSync(null)).toBe(false);
  });
});
