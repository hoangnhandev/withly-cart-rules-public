import "@shopify/ui-extensions/preact";
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";

const STATUS_TONE = { active: "success", draft: "info", disabled: "neutral" };
const ACTION_HREF = "extension:product-rules-action/admin.product-details.action.render";

export default async () => {
  render(<Extension />, document.body);
};

function Extension() {
  const { i18n, data } = shopify;
  const productId = data.selected?.[0]?.id;
  const [state, setState] = useState({ loading: true, rules: [], error: false });

  useEffect(() => {
    if (!productId) return;
    // Abort on unmount/product change so a navigation never leaves a dangling request
    // (seen as 499s in the dev proxy log) or a late state update.
    const controller = new AbortController();
    // Relative URL: Shopify resolves it against the app URL and adds the session token.
    fetch(`/api/product-rules?productId=${encodeURIComponent(productId)}`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((json) => setState({ loading: false, rules: json.rules ?? [], error: false }))
      .catch(() => {
        if (!controller.signal.aborted) setState({ loading: false, rules: [], error: true });
      });
    return () => controller.abort();
  }, [productId]);

  return (
    <s-admin-block heading={i18n.translate("heading")}>
      <s-stack direction="block" gap="base">
        {state.loading && <s-text color="subdued">{i18n.translate("loading")}</s-text>}
        {state.error && <s-banner tone="critical">{i18n.translate("loadError")}</s-banner>}
        {!state.loading && !state.error && state.rules.length === 0 && (
          <s-text>{i18n.translate("empty")}</s-text>
        )}
        {state.rules.map((rule) => (
          <s-stack key={rule.id} direction="block" gap="small-200">
            <s-stack direction="inline" gap="small-200" alignItems="center">
              <s-text type="strong">{rule.title}</s-text>
              <s-badge tone={STATUS_TONE[rule.status] ?? "neutral"}>
                {i18n.translate(`status.${rule.status}`)}
              </s-badge>
              <s-text color="subdued">
                {i18n.translate(rule.scope === "variant" ? "variantScope" : "productScope")}
              </s-text>
            </s-stack>
            <s-text>{rule.summary}</s-text>
            <s-link href={`app:app/rules/${encodeURIComponent(rule.id)}`}>{i18n.translate("edit")}</s-link>
          </s-stack>
        ))}
        {!state.loading && !state.error && (
          <s-stack direction="inline" gap="base">
            <s-link href={ACTION_HREF}>
              {i18n.translate(state.rules.length > 0 ? "quickEdit" : "create")}
            </s-link>
            <s-link href="app:app/rules">{i18n.translate("openApp")}</s-link>
          </s-stack>
        )}
      </s-stack>
    </s-admin-block>
  );
}
