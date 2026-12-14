import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData, useFetcher, useSearchParams, useRouteError } from "react-router";
import { useEffect, useState } from "react";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { merchantErrors } from "../domain/merchant-errors.server";
import { MERCHANT_COPY } from "../domain/merchant-errors";
import { safeLogger } from "../logger.server";
import {
  listRules,
  toggleRuleStatus,
  deleteRule,
  publishAllSnapshots,
} from "../domain/rule-service.server";
import type { RuleStatus } from "../domain/types";
import { loadRuleTargets } from "../domain/catalog-service.server";
import type { RuleTargetDisplay } from "../domain/catalog-types";
import { RulesTable } from "../components/RulesTable";
import { ContextualFooter } from "../components/ContextualFooter";
import { CartSimulator } from "../components/CartSimulator";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const rules = await listRules(session.shop);

  const targetIds = rules.map((r) => r.targetId);
  const catalogTargets: Record<string, RuleTargetDisplay> = {};
  let catalogError: string | null = null;

  try {
    const batchResult = await loadRuleTargets(admin, targetIds);
    if (batchResult.hasPermissionError) {
      catalogError = "App requires read_products permission to display catalog details.";
    }
    for (const [id, res] of batchResult.targets.entries()) {
      if (res.kind === "found") {
        catalogTargets[id] = res.target;
      }
    }
  } catch (err) {
    catalogError = "Failed to load product details from Shopify.";
  }

  const url = new URL(request.url);
  const justCreated = url.searchParams.get("justCreated") === "true";
  const ruleIdParam = url.searchParams.get("ruleId");
  const createdStatusParam = url.searchParams.get("status");
  return {
    shop: session.shop,
    rules,
    catalogTargets,
    catalogError,
    justCreated,
    ruleIdParam,
    createdStatusParam,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const formData = await request.formData();
  const intent = formData.get("intent")?.toString();

  if (intent === "toggle-status") {
    const id = formData.get("id")?.toString();
    const newStatus = formData.get("status")?.toString() as RuleStatus;

    if (!id || !newStatus) {
      return { success: false, message: "Missing id or status" };
    }

    const result = await toggleRuleStatus(session.shop, id, newStatus);
    if (!result.success) {
      const errors = merchantErrors("rule status change", result.errors);
      return {
        success: false,
        errors,
        message: errors.map((e) => e.message).join(" "),
      };
    }

    const pubResult = await publishAllSnapshots(session.shop, admin);
    if (!pubResult.success) {
      // The status change itself is kept either way (this route never rolls it back).
      safeLogger.warn("rule status publish failed", { outcome: pubResult.outcome, detail: pubResult.error });
      return { success: false, message: MERCHANT_COPY.publishUnconfirmed };
    }
    return { success: true, message: withMirrorWarning(`Rule updated to ${newStatus}`, pubResult.checkoutMirror?.warning) };
  }

  if (intent === "delete") {
    const id = formData.get("id")?.toString();
    if (!id) {
      return { success: false, message: "Missing rule ID" };
    }

    const deleted = await deleteRule(session.shop, id);
    if (!deleted) {
      return { success: false, message: "Couldn't delete the rule. Reload the page and try again." };
    }
    const pubResult = await publishAllSnapshots(session.shop, admin);
    if (!pubResult.success) {
      safeLogger.warn("rule delete publish failed", { outcome: pubResult.outcome, detail: pubResult.error });
      return {
        success: false,
        message:
          "The rule was deleted, but checkout wasn't updated yet. Open Cart Rules Home and press Sync checkout rules.",
      };
    }
    return { success: true, message: withMirrorWarning("Rule deleted successfully", pubResult.checkoutMirror?.warning) };
  }

  return { success: false, message: "Unknown action" };
};

function withMirrorWarning(message: string, warning?: string) {
  return warning ? `${message}. ${warning}` : message;
}

export default function RulesListPage() {
  const { rules, catalogTargets, catalogError, justCreated, ruleIdParam, createdStatusParam } =
    useLoaderData<typeof loader>();
  const [, setSearchParams] = useSearchParams();
  const [showCreatedBanner, setShowCreatedBanner] = useState(justCreated);

  const dismissCreatedBanner = () => {
    setShowCreatedBanner(false);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete("justCreated");
      next.delete("ruleId");
      next.delete("status");
      return next;
    });
  };
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();

  useEffect(() => {
    if (fetcher.data?.message) {
      shopify.toast.show(fetcher.data.message, {
        isError: !fetcher.data.success,
      });
    }
  }, [fetcher.data, shopify]);

  const handleToggleStatus = (id: string, newStatus: RuleStatus) => {
    fetcher.submit(
      { intent: "toggle-status", id, status: newStatus },
      { method: "post" },
    );
  };

  const handleDeleteRule = (id: string) => {
    fetcher.submit({ intent: "delete", id }, { method: "post" });
  };

  return (
    <s-page heading="Rules">
      <s-button slot="primary-action" href="/app/rules/new">
        Create rule
      </s-button>

      {showCreatedBanner && (
        <div style={{ marginBottom: "16px" }}>
          <s-banner tone="success" heading="Rule saved successfully!">
            <s-paragraph>
              {createdStatusParam === "active"
                ? "Your rule is active and published to Shopify Functions checkout enforcement."
                : "Your rule was saved as a draft. Activate it when you are ready to enforce checkout rules."}
            </s-paragraph>
            <div style={{ marginTop: "12px", display: "flex", gap: "10px" }}>
              <s-button
                variant="primary"
                href={
                  ruleIdParam
                    ? `/app?justCreated=true&ruleId=${encodeURIComponent(ruleIdParam)}`
                    : "/app?justCreated=true"
                }
              >
                View test instructions
              </s-button>
              <s-button onClick={dismissCreatedBanner}>
                Dismiss
              </s-button>
            </div>
          </s-banner>
        </div>
      )}

      <s-section>
        <RulesTable
          rules={rules}
          catalogTargets={catalogTargets}
          catalogError={catalogError}
          onToggleStatus={handleToggleStatus}
          onDeleteRule={handleDeleteRule}
          pendingRuleId={fetcher.state !== "idle" ? (fetcher.formData?.get("id") as string) : null}
        />
      </s-section>

      {rules.length > 0 && <CartSimulator rules={rules} catalogTargets={catalogTargets} />}

      <ContextualFooter />
    </s-page>
  );
}

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
