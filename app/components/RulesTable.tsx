import { useState, useRef, useEffect } from "react";
import type { WholesaleRule, RuleStatus } from "../domain/types";
import type { RuleTargetDisplay } from "../domain/catalog-types";
import { pluralNoun, pluralize } from "../domain/pluralize";

export interface RulesTableProps {
  rules: WholesaleRule[];
  catalogTargets: Record<string, RuleTargetDisplay>;
  catalogError?: string | null;
  onToggleStatus: (id: string, newStatus: RuleStatus) => void;
  onDeleteRule: (id: string) => void;
  pendingRuleId?: string | null;
}

const PAGE_SIZE = 25;

export function RulesTable({
  rules,
  catalogTargets,
  catalogError,
  onToggleStatus,
  onDeleteRule,
  pendingRuleId,
}: RulesTableProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [currentPage, setCurrentPage] = useState(1);
  const [ruleToDelete, setRuleToDelete] = useState<WholesaleRule | null>(null);
  const modalRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const el = modalRef.current as (HTMLElement & { showOverlay?: () => void; hideOverlay?: () => void }) | null;
    if (!el) return;

    if (ruleToDelete) {
      el.showOverlay?.();
    } else {
      el.hideOverlay?.();
    }
  }, [ruleToDelete]);

  useEffect(() => {
    const el = modalRef.current;
    if (!el) return;

    const handleHide = () => {
      setRuleToDelete(null);
    };

    el.addEventListener("hide", handleHide);
    return () => {
      el.removeEventListener("hide", handleHide);
    };
  }, []);
  // Filter rules on full dataset
  const filteredRules = rules.filter((rule) => {
    // 1. Status filter
    if (statusFilter !== "all" && rule.status !== statusFilter) {
      return false;
    }

    // 2. Search query filter (matches rule title, product title, variant title, SKU, targetId)
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase().trim();

    const matchesTitle = rule.title.toLowerCase().includes(q);
    const matchesTargetId = rule.targetId.toLowerCase().includes(q);

    const target = catalogTargets[rule.targetId];
    const matchesProductTitle = target?.productTitle?.toLowerCase().includes(q) || false;
    const matchesVariantTitle = target?.variantTitle?.toLowerCase().includes(q) || false;
    const matchesSku = target?.sku?.toLowerCase().includes(q) || false;

    return matchesTitle || matchesTargetId || matchesProductTitle || matchesVariantTitle || matchesSku;
  });

  // Client-side pagination
  const totalPages = Math.max(1, Math.ceil(filteredRules.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const startIndex = (safePage - 1) * PAGE_SIZE;
  const paginatedRules = filteredRules.slice(startIndex, startIndex + PAGE_SIZE);

  const handleSearchChange = (val: string) => {
    setSearchQuery(val);
    setCurrentPage(1); // Reset page on filter change
  };

  const handleStatusChange = (val: string) => {
    setStatusFilter(val);
    setCurrentPage(1);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
      {catalogError && (
        <s-banner tone="warning">
          {catalogError} Rule targets are shown with Shopify IDs.
        </s-banner>
      )}

      {/* Controls: Search, Filter, Counts */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "12px",
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", gap: "12px", flex: 1, minWidth: "280px", alignItems: "flex-end" }}>
          <div style={{ flex: 1 }}>
            <s-search-field
              label="Search rules"
              labelAccessibilityVisibility="exclusive"
              placeholder="Search by title, product, variant, SKU..."
              value={searchQuery}
              onInput={(e) =>
                handleSearchChange(e.currentTarget.value || "")
              }
            />
          </div>
          <div style={{ minWidth: "160px" }}>
            <s-select
              label="Filter by status"
              labelAccessibilityVisibility="exclusive"
              value={statusFilter}
              onInput={(e) =>
                handleStatusChange(e.currentTarget.value || "all")
              }
            >
              <s-option value="all">All Statuses</s-option>
              <s-option value="active">Active</s-option>
              <s-option value="draft">Draft</s-option>
              <s-option value="disabled">Disabled</s-option>
            </s-select>
          </div>
        </div>

        <div style={{ fontSize: "13px", color: "#6d7175" }}>
          Showing {paginatedRules.length} of {pluralize(filteredRules.length, "rule")}
        </div>
      </div>

      {/* Table & States */}
      {rules.length === 0 ? (
        <s-empty-state heading="No wholesale rules yet">
          <s-text slot="subheading">
            Create your first rule to enforce MOQ, case-pack multiples, and volume tier discounts.
          </s-text>
          <s-button slot="primary-action" variant="primary" href="/app/rules/new">
            Create Rule
          </s-button>
        </s-empty-state>
      ) : filteredRules.length === 0 ? (
        <s-empty-state heading="No rules match filters">
          <s-text slot="subheading">
            Try adjusting or clearing your search term or status filter.
          </s-text>
          <s-button
            slot="primary-action"
            variant="primary"
            onClick={() => {
              setSearchQuery("");
              setStatusFilter("all");
              setCurrentPage(1);
            }}
          >
            Clear Filters
          </s-button>
        </s-empty-state>
      ) : (
        <>
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Target & Rule</s-table-header>
              <s-table-header listSlot="secondary">Status</s-table-header>
              <s-table-header listSlot="inline">MOQ / Pack</s-table-header>
              <s-table-header listSlot="inline">Discount Tiers</s-table-header>
              <s-table-header listSlot="kicker">Actions</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {paginatedRules.map((rule) => {
                const target = catalogTargets[rule.targetId];
                const isPending = pendingRuleId === rule.id;
                const tierCount = rule.discountTiers.length;
                const maxTier =
                  tierCount > 0
                    ? Math.max(...rule.discountTiers.map((t) => t.percentage))
                    : 0;

                return (
                  <s-table-row key={rule.id}>
                    {/* Target & Rule */}
                    <s-table-cell>
                      <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                        {target?.image?.url ? (
                          <img
                            src={target.image.url}
                            alt={target.image.altText || target.productTitle}
                            style={{
                              width: "40px",
                              height: "40px",
                              objectFit: "cover",
                              borderRadius: "6px",
                              border: "1px solid #e1e3e5",
                            }}
                          />
                        ) : (
                          <div
                            style={{
                              width: "40px",
                              height: "40px",
                              borderRadius: "6px",
                              backgroundColor: "#edeeef",
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                              fontSize: "16px",
                            }}
                          >
                            📦
                          </div>
                        )}
                        <div>
                          <div style={{ fontWeight: 600, fontSize: "14px" }}>
                            {rule.title}
                          </div>
                          <div style={{ color: "#6d7175", fontSize: "12px", marginTop: "2px" }}>
                            {target ? (
                              <>
                                {target.productTitle}
                                {target.variantTitle ? ` · ${target.variantTitle}` : ""}
                                {target.sku ? ` (${target.sku})` : ""}
                              </>
                            ) : (
                              <span style={{ color: "#b45309" }}>
                                ⚠️ Target unavailable in Shopify catalog ({rule.targetId})
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </s-table-cell>

                    {/* Status */}
                    <s-table-cell>
                      {rule.status === "active" ? (
                        <s-badge tone="success">Active</s-badge>
                      ) : rule.status === "draft" ? (
                        <s-badge tone="info">Draft</s-badge>
                      ) : (
                        <s-badge tone="caution">Disabled</s-badge>
                      )}
                    </s-table-cell>

                    {/* MOQ / Pack */}
                    <s-table-cell>
                      <div>MOQ: <strong>{rule.moq}</strong></div>
                      <div style={{ color: "#6d7175", fontSize: "12px" }}>
                        Pack: {rule.casePackMultiple}
                      </div>
                    </s-table-cell>

                    {/* Discount Tiers */}
                    <s-table-cell>
                      {tierCount === 0 ? (
                        <span style={{ color: "#8c9196" }}>No discounts</span>
                      ) : (
                        <div>
                          <div><strong>{tierCount}</strong> {pluralNoun(tierCount, "tier")}</div>
                          <div style={{ color: "#15803d", fontSize: "12px" }}>
                            Up to {maxTier}% off
                          </div>
                        </div>
                      )}
                    </s-table-cell>

                    {/* Actions */}
                    <s-table-cell>
                      <div style={{ display: "inline-flex", gap: "8px" }}>
                        <s-button
                          href={`/app/rules/${rule.id}`}
                        >
                          Edit
                        </s-button>

                        <s-button
                          disabled={isPending}
                          onClick={() =>
                            onToggleStatus(
                              rule.id,
                              rule.status === "active" ? "disabled" : "active",
                            )
                          }
                        >
                          {rule.status === "active" ? "Disable" : "Activate"}
                        </s-button>

                        <s-button
                          tone="critical"
                          disabled={isPending}
                          onClick={() => setRuleToDelete(rule)}
                        >
                          Delete
                        </s-button>
                      </div>
                    </s-table-cell>
                  </s-table-row>
                );
              })}
            </s-table-body>
          </s-table>

          {/* Pagination Footer */}
          {totalPages > 1 && (
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                padding: "12px 16px",
                borderTop: "1px solid #e1e3e5",
                backgroundColor: "#f7f8f9",
              }}
            >
              <s-button
                disabled={safePage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              >
                Previous
              </s-button>
              <span style={{ fontSize: "13px", color: "#6d7175" }}>
                Page {safePage} of {totalPages}
              </span>
              <s-button
                disabled={safePage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              >
                Next
              </s-button>
            </div>
          )}
        </>
      )}

      {/* Polaris Web Component Delete Confirmation Modal (Permanently Mounted) */}
      <s-modal
        id="delete-rule-modal"
        ref={(node) => {
          modalRef.current = node as unknown as HTMLElement | null;
        }}
        heading={ruleToDelete ? `Delete "${ruleToDelete.title}"?` : "Delete Rule?"}
      >
        <s-paragraph>
          This will permanently delete the wholesale order rule and remove its configuration from checkout. This does not delete the product from your store.
        </s-paragraph>
        <s-button
          slot="primary-action"
          variant="primary"
          tone="critical"
          onClick={() => {
            if (ruleToDelete) {
              const id = ruleToDelete.id;
              setRuleToDelete(null);
              onDeleteRule(id);
            }
          }}
        >
          Delete Rule
        </s-button>
        <s-button
          slot="secondary-actions"
          onClick={() => setRuleToDelete(null)}
        >
          Cancel
        </s-button>
      </s-modal>
    </div>
  );
}
