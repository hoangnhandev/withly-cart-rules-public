import { describe, expect, it } from "vitest";
import { saveProgressMessage } from "../../app/components/RuleForm";

describe("save progress message", () => {
  it("names the catalog check and checkout publish while an active rule is saving", () => {
    expect(saveProgressMessage(true, true)).toBe(
      "Checking the catalog, then publishing checkout validation and the volume discount…",
    );
  });

  it("names the catalog check when the rule is not published", () => {
    expect(saveProgressMessage(true, false)).toBe(
      "Checking the catalog, then saving this rule…",
    );
  });

  it("is empty when the form is idle", () => {
    expect(saveProgressMessage(false, true)).toBe("");
  });
});
