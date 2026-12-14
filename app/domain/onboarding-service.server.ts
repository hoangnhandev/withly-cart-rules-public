import db from "../db.server";
import { safeLogger } from "../logger.server";
import type { WholesaleRule } from "./types";
import {
  computeRuleConfigFingerprint,
  generateRuleTestCases,
  selectOnboardingRule,
  type RuleOnboardingState,
} from "./onboarding";
import {
  getCheckoutSyncState,
  listRules,
  type CheckoutSyncState,
  type AdminGqlClient,
} from "./rule-service.server";
import { loadRuleTargets } from "./catalog-service.server";
import type { RuleTargetDisplay } from "./catalog-types";

export interface OnboardingData {
  shop: string;
  guideDismissed: boolean;
  selectedRule: WholesaleRule | null;
  targetDisplay: RuleTargetDisplay | null;
  targetUnavailable: boolean;
  state: RuleOnboardingState;
  syncState: CheckoutSyncState | null;
}

/**
 * Gets or initializes the onboarding state for a shop.
 * Pure read operation without auto-creating records if not present.
 */
export async function getShopOnboarding(
  shop: string,
  admin: AdminGqlClient,
  explicitRuleId?: string | null
): Promise<OnboardingData> {
  const [onboardingRecord, rules, syncState] = await Promise.all([
    db.shopOnboarding.findUnique({ where: { shop } }),
    listRules(shop),
    getCheckoutSyncState(shop, admin).catch((err) => {
      safeLogger.error("Failed to query checkout sync state for onboarding:", err);
      return null;
    }),
  ]);

  const guideDismissed = onboardingRecord?.guideDismissed ?? false;
  const confirmedRuleId = onboardingRecord?.testedRuleId ?? null;
  const confirmedFingerprint = onboardingRecord?.testedConfigFingerprint ?? null;
  const confirmedAt = onboardingRecord?.testedAt?.toISOString() ?? null;

  const selectedRule = selectOnboardingRule(rules, {
    explicitRuleId,
    confirmedRuleId,
  });

  // Resolve target catalog display if a rule is selected
  let targetDisplay: RuleTargetDisplay | null = null;
  let targetUnavailable = false;
  if (selectedRule) {
    try {
      const catalogResult = await loadRuleTargets(
        admin as unknown as Parameters<typeof loadRuleTargets>[0],
        [selectedRule.targetId]
      );
      const targetRes = catalogResult.targets.get(selectedRule.targetId);
      if (targetRes?.kind === "found") {
        targetDisplay = targetRes.target;
      } else if (targetRes?.kind === "unavailable") {
        targetUnavailable = true;
      }
    } catch (err) {
      safeLogger.error("Failed to query catalog for onboarding target:", err);
    }
  }

  const step1Completed = rules.length > 0;

  // Step 2: Selected rule is active AND checkout functions are ready
  // - Validation Function MUST be active
  // - If selected rule has discount tiers, Discount Function MUST also be active
  const isRuleActive = selectedRule?.status === "active";
  const isValActive =
    syncState?.validationOwner.kind === "matched" && syncState?.validationOwner.enabled === true;
  const hasTiers = (selectedRule?.discountTiers?.length ?? 0) > 0;
  const isDiscActive =
    syncState?.discountOwner.kind === "matched" && syncState?.discountOwner.enabled === true;

  const step2Completed =
    isRuleActive &&
    isValActive &&
    (!hasTiers || isDiscActive);

  // Fingerprint calculation
  const currentFingerprint = selectedRule ? computeRuleConfigFingerprint(selectedRule) : null;
  const isFingerprintMatch =
    Boolean(currentFingerprint && confirmedFingerprint && currentFingerprint === confirmedFingerprint);

  // Stale confirmation: Was confirmed before, but current fingerprint differs (e.g. MOQ/tiers edited)
  const isStaleConfirmation =
    Boolean(confirmedFingerprint && currentFingerprint && currentFingerprint !== confirmedFingerprint);

  // Step 3: Complete if step2 is complete AND manual confirmation matches current fingerprint
  const step3Completed = step2Completed && isFingerprintMatch;

  const testCases = selectedRule
    ? generateRuleTestCases(
        selectedRule,
        targetDisplay
          ? {
              productTitle: targetDisplay.productTitle,
              variantTitle: targetDisplay.variantTitle,
            }
          : undefined,
      )
    : [];

  return {
    shop,
    guideDismissed,
    selectedRule,
    targetDisplay,
    targetUnavailable,
    state: {
      rule: selectedRule,
      step1Completed,
      step2Completed,
      step3Completed,
      testCases,
      configFingerprint: currentFingerprint,
      confirmedFingerprint,
      confirmedAt,
      isStaleConfirmation,
    },
    syncState,
  };
}

/**
 * Sets guideDismissed to true for a shop.
 */
export async function dismissOnboardingGuide(shop: string): Promise<void> {
  await db.shopOnboarding.upsert({
    where: { shop },
    create: { shop, guideDismissed: true },
    update: { guideDismissed: true },
  });
}

/**
 * Sets guideDismissed to false for a shop (resumes checklist).
 */
export async function resumeOnboardingGuide(shop: string): Promise<void> {
  await db.shopOnboarding.upsert({
    where: { shop },
    create: { shop, guideDismissed: false },
    update: { guideDismissed: false },
  });
}

export type ConfirmTestResult =
  | { success: true }
  | { success: false; error: string };

/**
 * Atomically confirms merchant testing for an owned rule with fingerprint verification.
 * Invariants:
 * 1. Rule must exist and belong to authenticated shop.
 * 2. Rule must be active.
 * 3. Client submitted fingerprint must match currently re-read rule config fingerprint.
 * 4. Shopify functions must be ready.
 * 5. Serialized check: confirms rule updatedAt has not changed since check started.
 */
export async function confirmRuleTest(
  shop: string,
  admin: AdminGqlClient,
  ruleId: string,
  submittedFingerprint: string
): Promise<ConfirmTestResult> {
  return await db.$transaction(async (tx) => {
    // 1. Initial read inside transaction
    const ruleRow = await tx.wholesaleRule.findUnique({
      where: { id: ruleId },
    });

    if (!ruleRow || ruleRow.shop !== shop) {
      return { success: false, error: "Rule not found or unauthorized" };
    }

    if (ruleRow.status !== "active") {
      return { success: false, error: "Rule must be active to confirm storefront test" };
    }

    let parsedTiers = [];
    try {
      parsedTiers = JSON.parse(ruleRow.discountTiers);
    } catch {
      return { success: false, error: "Corrupted rule discount tiers" };
    }

    const rule: WholesaleRule =
      ruleRow.targetType === "product"
        ? {
            id: ruleRow.id,
            title: ruleRow.title,
            status: ruleRow.status as "draft" | "active" | "disabled",
            targetType: "product",
            targetId: ruleRow.targetId,
            moq: ruleRow.moq,
            casePackMultiple: ruleRow.casePackMultiple,
            discountTiers: parsedTiers,
            createdAt: ruleRow.createdAt.toISOString(),
            updatedAt: ruleRow.updatedAt.toISOString(),
          }
        : {
            id: ruleRow.id,
            title: ruleRow.title,
            status: ruleRow.status as "draft" | "active" | "disabled",
            targetType: "variant",
            targetId: ruleRow.targetId,
            productId: ruleRow.productId ?? "",
            moq: ruleRow.moq,
            casePackMultiple: ruleRow.casePackMultiple,
            discountTiers: parsedTiers,
            createdAt: ruleRow.createdAt.toISOString(),
            updatedAt: ruleRow.updatedAt.toISOString(),
          };

    const currentFingerprint = computeRuleConfigFingerprint(rule);
    if (currentFingerprint !== submittedFingerprint) {
      return {
        success: false,
        error: "Rule configuration changed since page loaded. Please review new test cases and confirm again.",
      };
    }

    // 2. Verify Shopify Function readiness
    let syncState: CheckoutSyncState | null = null;
    try {
      syncState = await getCheckoutSyncState(shop, admin);
    } catch {
      return { success: false, error: "Failed to verify Shopify checkout status" };
    }

    const isValActive =
      syncState?.validationOwner.kind === "matched" && syncState?.validationOwner.enabled === true;
    const hasTiers = rule.discountTiers.length > 0;
    const isDiscActive =
      syncState?.discountOwner.kind === "matched" && syncState?.discountOwner.enabled === true;

    if (!isValActive) {
      return { success: false, error: "Cart Validation function is not active at checkout" };
    }
    if (hasTiers && !isDiscActive) {
      return { success: false, error: "Volume Tier Discount function is not active at checkout" };
    }

    // 3. Atomically re-verify rule was not mutated or deleted during readback
    const recheckedRule = await tx.wholesaleRule.findUnique({
      where: { id: ruleId },
    });
    if (
      !recheckedRule ||
      recheckedRule.shop !== shop ||
      recheckedRule.status !== "active" ||
      recheckedRule.updatedAt.getTime() !== ruleRow.updatedAt.getTime()
    ) {
      return {
        success: false,
        error: "Rule configuration modified concurrently. Confirmation aborted.",
      };
    }

    // 4. Persist confirmation
    await tx.shopOnboarding.upsert({
      where: { shop },
      create: {
        shop,
        guideDismissed: false,
        testedRuleId: rule.id,
        testedConfigFingerprint: currentFingerprint,
        testedAt: new Date(),
      },
      update: {
        testedRuleId: rule.id,
        testedConfigFingerprint: currentFingerprint,
        testedAt: new Date(),
      },
    });

    return { success: true };
  });
}
