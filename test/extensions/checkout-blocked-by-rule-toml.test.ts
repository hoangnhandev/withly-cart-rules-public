import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {describe, expect, it} from "vitest";

const FLOW_TRIGGER_DESCRIPTION_MAX = 140;

function extensionDescription(src: string): string {
  const beforeSettings = src.split(/\n\[settings\]/, 1)[0];
  const match = beforeSettings.match(/^description\s*=\s*"((?:\\.|[^"\\])*)"/m);
  if (!match) {
    throw new Error("checkout-blocked-by-rule extension description is missing");
  }
  return match[1];
}

describe("checkout-blocked-by-rule Flow trigger TOML", () => {
  it("keeps the merchant-facing description at most 140 characters", () => {
    const src = readFileSync(
      resolve(process.cwd(), "extensions/checkout-blocked-by-rule/shopify.extension.toml"),
      "utf8",
    );
    const description = extensionDescription(src);
    expect(description.length).toBeLessThanOrEqual(FLOW_TRIGGER_DESCRIPTION_MAX);
  });
});
