import { describe, it, expect } from "vitest";
import {
  NEW_RULE,
  formAfterSaveError,
  formFor,
  saveErrorLines,
  type RuleView,
} from "../extensions/product-rules-action/src/form-state";

const server: RuleView = {
  id: "r1",
  title: "Case of 6",
  status: "active",
  scope: "product",
  moq: 12,
  casePackMultiple: 6,
  discountTiers: [{ minQuantity: 24, percentage: 10 }],
  updatedAt: "2026-11-10T11:55:57.331Z",
};

describe("action extension form state after a failed save", () => {
  const edited = { ...formFor({ ...server, updatedAt: "2026-11-10T11:48:00.000Z" }), moq: "18" };

  it("reloads the server values and version on a real concurrent modification", () => {
    const fresh = [{ ...server, title: "Changed elsewhere" }];
    const next = formAfterSaveError(
      edited,
      { errors: [{ code: "CONCURRENT_MODIFICATION", message: "…" }] },
      fresh,
    );
    expect(next.reloaded).toBe(true);
    expect(next.form).toMatchObject({ title: "Changed elsewhere", moq: "12", expectedUpdatedAt: server.updatedAt });
  });

  it("keeps the merchant's input but adopts the token after its own rolled-back save", () => {
    const next = formAfterSaveError(
      edited,
      { errors: [{ code: "PUBLISH_FAILED" }], currentUpdatedAt: "2026-11-10T12:00:00.000Z" },
      [server],
    );
    expect(next.reloaded).toBe(false);
    expect(next.form).toMatchObject({ moq: "18", expectedUpdatedAt: "2026-11-10T12:00:00.000Z" });
  });

  it("leaves the form alone for validation errors (nothing was written)", () => {
    const next = formAfterSaveError(edited, { errors: [{ code: "MOQ_INCOMPATIBLE_WITH_CASE_PACK" }] }, [server]);
    expect(next).toEqual({ form: edited, reloaded: false });
  });

  it("never touches a new-rule form and survives a failed refetch", () => {
    const blank = formFor(null);
    expect(blank.id).toBe(NEW_RULE);
    expect(formAfterSaveError(blank, { errors: [{ code: "CONCURRENT_MODIFICATION" }] }, null).form).toBe(blank);
    expect(formAfterSaveError(edited, { errors: [{ code: "CONCURRENT_MODIFICATION" }] }, null)).toEqual({
      form: edited,
      reloaded: false,
    });
  });
});

describe("action extension red alert lines", () => {
  it("shows NO red alert on a concurrent modification (info banner only)", () => {
    expect(
      saveErrorLines({
        errors: [{ code: "CONCURRENT_MODIFICATION", message: "Rule 81b10a9c-05bb-4799-93ec-d5c5db752afa was modified concurrently by another request" }],
      }),
    ).toEqual([]);
  });

  it("maps known codes to i18n keys and never echoes server text with ids", () => {
    expect(saveErrorLines({ errors: [{ code: "PUBLISH_FAILED", message: "Discount resolution failed: Title must be unique" }] })).toEqual([
      { key: "errors.publishFailed" },
    ]);
    expect(saveErrorLines({ errors: [{ code: "PUBLISH_UNCONFIRMED", message: "Transaction already closed" }] })).toEqual([
      { key: "errors.publishUnconfirmed" },
    ]);
    expect(
      saveErrorLines({
        errors: [
          { code: "ACTIVE_TARGET_OVERLAP", message: "Active variant rule (x) targets gid://shopify/Product/1" },
          { code: "DUPLICATE_ACTIVE_TARGET", message: "Multiple active rules found targeting gid://shopify/Product/1" },
        ],
      }),
    ).toEqual([{ key: "errors.overlap" }]);
  });

  it("keeps id-free field validation text, falls back to generic otherwise", () => {
    const msg = "MOQ (10) must be greater than or equal to and a multiple of case pack multiple (6)";
    expect(saveErrorLines({ errors: [{ code: "MOQ_INCOMPATIBLE_WITH_CASE_PACK", message: msg }] })).toEqual([{ text: msg }]);
    expect(saveErrorLines({ errors: [{ code: "TIER_BELOW_MOQ", message: "Rule 81b10a9c-05bb-4799-93ec-d5c5db752afa tier" }] })).toEqual([
      { key: "errors.generic" },
    ]);
    expect(saveErrorLines({ errors: [{ code: "WHO_KNOWS", message: "raw" }] })).toEqual([{ key: "errors.generic" }]);
    expect(saveErrorLines({})).toEqual([{ key: "errors.generic" }]);
  });

  it("every mapped key exists in the extension locale", async () => {
    const locale = (await import("../extensions/product-rules-action/locales/en.default.json")).default as {
      errors: Record<string, string>;
    };
    const codes = ["RULE_NOT_FOUND", "PUBLISH_FAILED", "PUBLISH_UNCONFIRMED", "ACTIVE_TARGET_OVERLAP", "INVALID_TARGET", "INVALID_STATUS", "INVALID_QUANTITY", "INVALID_TIER", "INVALID_PERCENTAGE", "SNAPSHOT_TOO_LARGE", "X"];
    for (const code of codes) {
      for (const line of saveErrorLines({ errors: [{ code }] })) {
        if ("key" in line) expect(locale.errors[line.key.replace("errors.", "")]).toBeTruthy();
      }
    }
  });
});
