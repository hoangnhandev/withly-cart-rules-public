import { describe, expect, it } from "vitest";
import {
  missingTargetMessage,
  targetIdIsSelected,
} from "../../app/domain/target-selection";

describe("target selection", () => {
  it("treats either catalog GID as a selection so type mismatches reach catalog verification", () => {
    expect(targetIdIsSelected("gid://shopify/Product/100")).toBe(true);
    expect(targetIdIsSelected("gid://shopify/ProductVariant/200")).toBe(true);
  });

  it("rejects an empty or non-GID target", () => {
    expect(targetIdIsSelected("")).toBe(false);
    expect(targetIdIsSelected("100")).toBe(false);
    expect(targetIdIsSelected("gid://shopify/Collection/1")).toBe(false);
  });

  it("asks for the control the merchant is using", () => {
    expect(missingTargetMessage("product")).toBe(
      "Select a product before saving this rule.",
    );
    expect(missingTargetMessage("variant")).toBe(
      "Select a variant before saving this rule.",
    );
  });
});
