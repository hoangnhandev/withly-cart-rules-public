import "@shopify/ui-extensions/preact";
import { render } from "preact";
import { cartLineMessage, entryForLine, parseMirror } from "./message";

export default async () => {
  render(<Extension />, document.body);
};

function Extension() {
  const line = shopify.target.value;
  const mirror = (shopify.appMetafields.value ?? []).find(
    (entry) => entry.metafield?.key === "checkout_rules" && entry.target?.type === "shop",
  );
  // Missing or malformed mirror: render nothing (the Functions still enforce the rules).
  const rules = parseMirror(mirror?.metafield?.value);
  const entry = entryForLine(rules, line?.merchandise?.id, line?.merchandise?.product?.id);
  const message = cartLineMessage(entry, line?.quantity ?? 0);
  if (!message) return null;

  const { i18n } = shopify;
  let text;
  let tone = "info";
  switch (message.kind) {
    case "minimum":
      text = i18n.translate("minimum", { min: message.min, more: message.more });
      tone = "warning";
      break;
    case "multiple":
      text = message.lower
        ? i18n.translate("multiple", { multiple: message.multiple, lower: message.lower, higher: message.higher })
        : i18n.translate("multipleNoLower", { multiple: message.multiple, higher: message.higher });
      tone = "warning";
      break;
    case "nextTier":
      text = i18n.translate("nextTier", { more: message.more, percent: message.percent });
      break;
    default:
      text = i18n.translate("tierApplied", { percent: message.percent });
      tone = "success";
  }
  return (
    <s-text tone={tone} type="small">
      {text}
    </s-text>
  );
}
