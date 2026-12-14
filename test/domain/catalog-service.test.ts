import { describe, it, expect, vi } from "vitest";
import { loadRuleTargets, verifyRuleTarget } from "../../app/domain/catalog-service.server";

describe("catalog-service.server", () => {
  describe("loadRuleTargets", () => {
    it("returns empty map when no target IDs provided", async () => {
      const admin = { graphql: vi.fn() };
      const result = await loadRuleTargets(admin, []);
      expect(result.targets.size).toBe(0);
      expect(result.hasPermissionError).toBe(false);
      expect(admin.graphql).not.toHaveBeenCalled();
    });

    it("batches requests and correctly maps Products and ProductVariants", async () => {
      const mockNodes = [
        {
          id: "gid://shopify/Product/123",
          __typename: "Product",
          title: "Wholesale Widget",
          featuredImage: { url: "https://cdn.shopify.com/prod.png", altText: "Widget Image" },
        },
        {
          id: "gid://shopify/ProductVariant/456",
          __typename: "ProductVariant",
          title: "Blue / XL",
          sku: "WIDGET-BL-XL",
          image: { url: "https://cdn.shopify.com/var.png", altText: "Variant Image" },
          product: {
            id: "gid://shopify/Product/123",
            title: "Wholesale Widget",
            featuredImage: { url: "https://cdn.shopify.com/prod.png", altText: "Widget Image" },
          },
        },
        null, // unavailable node
      ];

      const admin = {
        graphql: vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => ({
            data: { nodes: mockNodes },
          }),
        }),
      };

      const ids = [
        "gid://shopify/Product/123",
        "gid://shopify/ProductVariant/456",
        "gid://shopify/Product/999",
      ];

      const result = await loadRuleTargets(admin, ids);

      expect(admin.graphql).toHaveBeenCalledTimes(1);
      expect(result.targets.size).toBe(3);

      const prodRes = result.targets.get("gid://shopify/Product/123");
      expect(prodRes).toEqual({
        kind: "found",
        target: {
          targetId: "gid://shopify/Product/123",
          targetType: "product",
          productId: "gid://shopify/Product/123",
          productTitle: "Wholesale Widget",
          image: { url: "https://cdn.shopify.com/prod.png", altText: "Widget Image" },
        },
      });

      const varRes = result.targets.get("gid://shopify/ProductVariant/456");
      expect(varRes).toEqual({
        kind: "found",
        target: {
          targetId: "gid://shopify/ProductVariant/456",
          targetType: "variant",
          productId: "gid://shopify/Product/123",
          productTitle: "Wholesale Widget",
          variantTitle: "Blue / XL",
          sku: "WIDGET-BL-XL",
          image: { url: "https://cdn.shopify.com/var.png", altText: "Variant Image" },
        },
      });

      const unavailRes = result.targets.get("gid://shopify/Product/999");
      expect(unavailRes).toEqual({
        kind: "unavailable",
        targetId: "gid://shopify/Product/999",
      });
    });

    it("handles HTTP 403 / permission errors gracefully", async () => {
      const admin = {
        graphql: vi.fn().mockResolvedValue({
          ok: false,
          status: 403,
          json: async () => ({ errors: [{ message: "Access denied" }] }),
        }),
      };

      const result = await loadRuleTargets(admin, ["gid://shopify/Product/123"]);
      expect(result.hasPermissionError).toBe(true);
      const res = result.targets.get("gid://shopify/Product/123");
      expect(res).toEqual({
        kind: "error",
        targetId: "gid://shopify/Product/123",
        reason: "permission",
      });
    });

    it("batches more than 250 IDs across multiple requests", async () => {
      const ids: string[] = [];
      for (let i = 0; i < 255; i++) {
        ids.push(`gid://shopify/Product/${i}`);
      }

      const admin = {
        graphql: vi.fn().mockImplementation((_query, options) => {
          const reqIds = options?.variables?.ids || [];
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({
              data: {
                nodes: reqIds.map((id: string) => ({
                  id,
                  __typename: "Product",
                  title: `Product ${id}`,
                })),
              },
            }),
          });
        }),
      };

      const result = await loadRuleTargets(admin, ids);
      expect(admin.graphql).toHaveBeenCalledTimes(2);
      expect(result.targets.size).toBe(255);
    });
  });

  describe("verifyRuleTarget", () => {
    it("returns valid when product target exists and matches", async () => {
      const admin = {
        graphql: vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              nodes: [
                {
                  id: "gid://shopify/Product/100",
                  __typename: "Product",
                  title: "Awesome Tea",
                },
              ],
            },
          }),
        }),
      };

      const res = await verifyRuleTarget(admin, "gid://shopify/Product/100", "product");
      expect(res.valid).toBe(true);
      expect(res.target?.productTitle).toBe("Awesome Tea");
    });

    it("rejects when type does not match expected targetType", async () => {
      const admin = {
        graphql: vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              nodes: [
                {
                  id: "gid://shopify/Product/100",
                  __typename: "Product",
                  title: "Awesome Tea",
                },
              ],
            },
          }),
        }),
      };

      const res = await verifyRuleTarget(admin, "gid://shopify/Product/100", "variant");
      expect(res.valid).toBe(false);
      expect(res.errorCode).toBe("TYPE_MISMATCH");
    });

    it("verifies variant target and checks parent product", async () => {
      const admin = {
        graphql: vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              nodes: [
                {
                  id: "gid://shopify/ProductVariant/200",
                  __typename: "ProductVariant",
                  title: "Pack of 10",
                  product: {
                    id: "gid://shopify/Product/100",
                    title: "Awesome Tea",
                  },
                },
              ],
            },
          }),
        }),
      };

      // Correct parent
      const validRes = await verifyRuleTarget(
        admin,
        "gid://shopify/ProductVariant/200",
        "variant",
        "gid://shopify/Product/100",
      );
      expect(validRes.valid).toBe(true);
      expect(validRes.target?.productId).toBe("gid://shopify/Product/100");

      // Mismatched / spoofed parent
      const invalidRes = await verifyRuleTarget(
        admin,
        "gid://shopify/ProductVariant/200",
        "variant",
        "gid://shopify/Product/999",
      );
      expect(invalidRes.valid).toBe(false);
      expect(invalidRes.errorCode).toBe("PARENT_MISMATCH");
    });

    it("returns PERMISSION_DENIED when permission error occurs", async () => {
      const admin = {
        graphql: vi.fn().mockResolvedValue({
          ok: false,
          status: 403,
          json: async () => ({ errors: [{ message: "Unauthorized" }] }),
        }),
      };

      const res = await verifyRuleTarget(admin, "gid://shopify/Product/100", "product");
      expect(res.valid).toBe(false);
      expect(res.errorCode).toBe("PERMISSION_DENIED");
    });
  });
});
