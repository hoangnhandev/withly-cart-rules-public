import "@shopify/ui-extensions/preact";
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { parseTiers } from "./tiers";
import { NEW_RULE as NEW, formAfterSaveError, formFor, saveErrorLines } from "./form-state";

export default async () => {
  render(<Extension />, document.body);
};

function Extension() {
  const { i18n, close, data } = shopify;
  const productId = data.selected?.[0]?.id;
  const [rules, setRules] = useState([]);
  const [form, setForm] = useState(formFor(null));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState([]);
  // "The rule wasn't saved." only when that is true (not for load errors or a kept-but-unconfirmed save).
  const [errorHeading, setErrorHeading] = useState("");
  const [saved, setSaved] = useState(false);
  const [warning, setWarning] = useState("");
  const [notice, setNotice] = useState("");

  const loadRules = (signal) =>
    fetch(`/api/product-rules?productId=${encodeURIComponent(productId)}`, { signal }).then((res) =>
      res.ok ? res.json().then((json) => json.rules ?? []) : Promise.reject(new Error(String(res.status))),
    );

  useEffect(() => {
    if (!productId) return;
    const controller = new AbortController();
    loadRules(controller.signal)
      .then((list) => {
        setRules(list);
        // Default to the product-level rule if there is one, else a new rule.
        setForm(formFor(list.find((r) => r.scope === "product") ?? null));
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setErrorHeading("");
        setErrors([i18n.translate("loadError")]);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productId, i18n]);

  // After any failed save, refetch so the form never keeps a stale version token.
  async function refreshAfterError(body) {
    let fresh = null;
    try {
      fresh = await loadRules();
      setRules(fresh);
    } catch {
      // Keep the current list; the server stays authoritative on the next save.
    }
    const next = formAfterSaveError(form, body, fresh);
    setForm(next.form);
    if (next.reloaded) setNotice(i18n.translate("reloaded"));
  }

  const set = (key) => (event) => setForm((f) => ({ ...f, [key]: event.currentTarget.value }));

  const pickRule = (event) => {
    const id = event.currentTarget.value;
    setForm(formFor(rules.find((r) => r.id === id) ?? null));
    setErrors([]);
    setSaved(false);
    setNotice("");
  };

  async function save() {
    const tiers = parseTiers(form.tiers);
    if (!tiers.ok) {
      setErrorHeading(i18n.translate("saveError"));
      setErrors([tiers.error]);
      return;
    }
    setSaving(true);
    setErrors([]);
    setSaved(false);
    setWarning("");
    setNotice("");
    try {
      const res = await fetch("/api/product-rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: form.id === NEW ? undefined : form.id,
          productId,
          title: form.title,
          status: form.status,
          moq: form.moq,
          casePackMultiple: form.casePackMultiple,
          discountTiers: tiers.tiers,
          expectedUpdatedAt: form.id === NEW ? undefined : form.expectedUpdatedAt,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        // Conflict -> no red alert (refreshAfterError shows the info banner instead).
        const lines = saveErrorLines(json);
        const kept = lines.some((line) => "key" in line && line.key === "errors.publishUnconfirmed");
        setErrorHeading(kept ? "" : i18n.translate("saveError"));
        setErrors(lines.map((line) => ("key" in line ? i18n.translate(line.key) : line.text)));
        await refreshAfterError(json);
        return;
      }
      const rule = json.rule;
      setRules((list) => [...list.filter((r) => r.id !== rule.id), rule]);
      setForm(formFor(rule));
      setSaved(true);
      setWarning(json.warning ?? "");
    } catch {
      setErrorHeading(i18n.translate("saveError"));
      setErrors([i18n.translate("errors.generic")]);
    } finally {
      setSaving(false);
    }
  }

  return (
    <s-admin-action heading={i18n.translate("heading")} loading={loading}>
      <s-stack direction="block" gap="base">
        {errors.length > 0 && (
          <s-banner tone="critical" heading={errorHeading || undefined}>
            {errors.map((message) => (
              <s-paragraph key={message}>{message}</s-paragraph>
            ))}
          </s-banner>
        )}
        {notice && <s-banner tone="info">{notice}</s-banner>}
        {saved && <s-banner tone="success">{i18n.translate("saved")}</s-banner>}
        {saved && warning && <s-banner tone="warning">{warning}</s-banner>}
        <s-select label={i18n.translate("ruleSelect")} value={form.id} onChange={pickRule}>
          <s-option value={NEW}>{i18n.translate("newRule")}</s-option>
          {rules.map((r) => (
            <s-option key={r.id} value={r.id}>{`${r.title} (${i18n.translate(`statusOptions.${r.status}`)})`}</s-option>
          ))}
        </s-select>
        {form.scope === "variant" && <s-text color="subdued">{i18n.translate("variantNote")}</s-text>}
        <s-text-field label={i18n.translate("title")} value={form.title} onInput={set("title")} />
        <s-select label={i18n.translate("status")} value={form.status} onChange={set("status")}>
          <s-option value="active">{i18n.translate("statusOptions.active")}</s-option>
          <s-option value="draft">{i18n.translate("statusOptions.draft")}</s-option>
          <s-option value="disabled">{i18n.translate("statusOptions.disabled")}</s-option>
        </s-select>
        <s-number-field label={i18n.translate("moq")} min={1} step={1} value={form.moq} onInput={set("moq")} />
        <s-number-field
          label={i18n.translate("multiple")}
          min={1}
          step={1}
          value={form.casePackMultiple}
          onInput={set("casePackMultiple")}
        />
        <s-text-field
          label={i18n.translate("tiers")}
          details={i18n.translate("tiersHelp")}
          value={form.tiers}
          onInput={set("tiers")}
        />
      </s-stack>
      <s-button slot="primary-action" variant="primary" loading={saving} disabled={loading || saving} onClick={save}>
        {i18n.translate(saving ? "saving" : "save")}
      </s-button>
      <s-button slot="secondary-actions" onClick={() => close()}>
        {i18n.translate("cancel")}
      </s-button>
    </s-admin-action>
  );
}
