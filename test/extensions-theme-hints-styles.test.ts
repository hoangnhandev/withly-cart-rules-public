import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "../extensions/cart-theme-hints");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

describe("theme hints styles", () => {
  const blocks = ["blocks/cart-hints-embed.liquid", "blocks/cart-hints.liquid"];

  it("does not declare a schema stylesheet (it would be a render-blocking <link> on every page)", () => {
    expect(existsSync(resolve(root, "assets/cart-hints.css"))).toBe(false);
    for (const b of blocks) {
      const src = read(b);
      const schema = JSON.parse(src.slice(src.indexOf("{% schema %}") + 12, src.indexOf("{% endschema %}")));
      expect(schema.stylesheet, b).toBeUndefined();
      expect(src).not.toContain("cart-hints.css");
    }
  });

  it("inlines the styles only when the shop has rules, via one shared snippet", () => {
    const embed = read("blocks/cart-hints-embed.liquid");
    expect(embed.indexOf("render 'wcr-styles'")).toBeGreaterThan(embed.indexOf("{%- if wcr_mirror.r != blank -%}"));
    expect(embed.indexOf("render 'wcr-styles'")).toBeLessThan(embed.indexOf("{%- endif -%}"));
    const block = read("blocks/cart-hints.liquid");
    expect(block.indexOf("render 'wcr-styles'")).toBeGreaterThan(block.indexOf("{%- if wcr_rules != blank -%}"));
  });

  it("keeps every rule the hints need, including the display:none that hides the data container", () => {
    const css = read("snippets/wcr-styles.liquid");
    expect(css).toMatch(/<style>[\s\S]*<\/style>/);
    for (const needle of [
      ".wcr-hints[hidden]",
      "[data-wcr-embed][hidden]",
      "display:none!important",
      ".wcr-hints__list",
      ".wcr-hint{",
      ".wcr-hint__msg[data-wcr-tone=warning]",
      ".wcr-hint__msg[data-wcr-tone=success]",
    ]) {
      expect(css, needle).toContain(needle);
    }
  });
});
