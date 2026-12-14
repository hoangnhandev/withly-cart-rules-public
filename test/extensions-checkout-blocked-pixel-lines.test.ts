import {describe, expect, it} from "vitest";
import {collectCheckoutLines} from "../extensions/checkout-blocked-pixel/src/lines";

describe("pixel checkout line collection", () => {
  const clay = {
    productId: "gid://shopify/Product/8294580486188",
    variantId: "gid://shopify/ProductVariant/44999001111",
    quantity: 1,
  };

  it("reads checkout.lineItems and cart.lines, and skips sources that have no merchandise", () => {
    expect(
      collectCheckoutLines([
        {lineItems: []},
        {
          lineItems: [
            {
              title: "Clay Purifying Mask",
              quantity: 1,
              variant: {id: clay.variantId, product: {id: clay.productId, title: "Clay Purifying Mask"}},
            },
          ],
        },
      ]),
    ).toEqual([clay]);
    expect(
      collectCheckoutLines([
        {
          lines: [
            {quantity: 1, merchandise: {id: clay.variantId, product: {id: clay.productId}}},
          ],
        },
      ]),
    ).toEqual([clay]);
  });

  it("returns no lines when checkout context is missing, so the server can omit product and quantity", () => {
    expect(collectCheckoutLines([undefined, null, {}, {lineItems: [{title: "x", quantity: 1}]}])).toEqual(
      [],
    );
  });

  it("reads numeric merchandise ids and walks an init.data.cart snapshot", () => {
    expect(
      collectCheckoutLines([
        {
          data: {
            cart: {
              lines: [{quantity: 1, merchandise: {id: 44999001111, product: {id: 8294556925996}}}],
            },
          },
        },
      ]),
    ).toEqual([
      {
        productId: "gid://shopify/Product/8294556925996",
        variantId: "gid://shopify/ProductVariant/44999001111",
        quantity: 1,
      },
    ]);
  });

  it("converts numeric checkout lineItem ids (web pixel format) to GIDs", () => {
    expect(
      collectCheckoutLines([
        {
          lineItems: [
            {quantity: 1, variant: {id: "44999001111", product: {id: "8294556925996"}}},
          ],
        },
      ]),
    ).toEqual([
      {
        productId: "gid://shopify/Product/8294556925996",
        variantId: "gid://shopify/ProductVariant/44999001111",
        quantity: 1,
      },
    ]);
  });
});
