import { describe, expect, it } from "vitest";
import { pluralNoun, pluralize, ruleStatusCountsLabel } from "../../app/domain/pluralize";

describe("pluralize", () => {
  it("uses the singular noun only when the count is exactly 1", () => {
    expect(pluralize(1, "tier")).toBe("1 tier");
    expect(pluralize(1, "rule")).toBe("1 rule");
    expect(pluralize(1, "unit")).toBe("1 unit");
    expect(pluralize(1, "product")).toBe("1 product");
    expect(pluralNoun(1, "tier")).toBe("tier");
  });

  it("uses the plural for zero and for every count other than 1", () => {
    expect(pluralize(0, "tier")).toBe("0 tiers");
    expect(pluralize(2, "tier")).toBe("2 tiers");
    expect(pluralize(12, "rule")).toBe("12 rules");
    expect(pluralNoun(0, "unit")).toBe("units");
    expect(pluralNoun(2, "product")).toBe("products");
  });

  it("accepts an irregular plural", () => {
    expect(pluralize(1, "person", "people")).toBe("1 person");
    expect(pluralize(2, "person", "people")).toBe("2 people");
    expect(pluralNoun(0, "person", "people")).toBe("people");
  });
});

describe("ruleStatusCountsLabel", () => {
  it("pluralizes drafts and disabled rules, including zero", () => {
    expect(ruleStatusCountsLabel(2, 0)).toBe("2 drafts, 0 disabled rules");
    expect(ruleStatusCountsLabel(0, 0)).toBe("0 drafts, 0 disabled rules");
    expect(ruleStatusCountsLabel(1, 1)).toBe("1 draft, 1 disabled rule");
    expect(ruleStatusCountsLabel(2, 2, 5)).toBe("2 drafts, 2 disabled rules, 5 total");
  });
});

