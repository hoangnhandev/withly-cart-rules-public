export type RuleTargetType = "product" | "variant";

export type RuleStatus = "draft" | "active" | "disabled";

export interface DiscountTier {
  minQuantity: number;
  percentage: number;
}

export interface BaseWholesaleRule {
  id: string;
  title: string;
  status: RuleStatus;
  moq: number;
  casePackMultiple: number;
  discountTiers: DiscountTier[];
  createdAt?: string;
  updatedAt?: string;
}

export interface ProductWholesaleRule extends BaseWholesaleRule {
  targetType: "product";
  targetId: string;
  productId?: undefined;
}

export interface VariantWholesaleRule extends BaseWholesaleRule {
  targetType: "variant";
  targetId: string;
  productId: string;
}

export type WholesaleRule = ProductWholesaleRule | VariantWholesaleRule;

export interface RuleConfig {
  version: number;
  rules: WholesaleRule[];
}

export interface ValidationRuleItem {
  id: string;
  targetType: RuleTargetType;
  targetId: string;
  productId?: string;
  moq: number;
  casePackMultiple: number;
}

export interface ValidationFunctionConfig {
  version: number;
  rules: ValidationRuleItem[];
}

export interface DiscountRuleItem {
  id: string;
  targetType: RuleTargetType;
  targetId: string;
  /** Same order constraints as the validation snapshot, so blocked quantities earn no tier. */
  moq: number;
  casePackMultiple: number;
  discountTiers: DiscountTier[];
}

export interface DiscountFunctionConfig {
  version: number;
  rules: DiscountRuleItem[];
}
