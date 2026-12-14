import type { RuleStatus } from "../domain/types";

const STATUS_TONE: Record<RuleStatus, "success" | "info" | "caution"> = {
  active: "success",
  draft: "info",
  disabled: "caution",
};

/**
 * Rule title plus its status badge.
 * The title wraps on its own line. The badge sits underneath at its natural
 * width, so a long title cannot squeeze ACTIVE / DRAFT / DISABLED into an ellipsis.
 */
export function RuleTitleBadge({
  title,
  status,
  titleSize = "14px",
}: {
  title: string;
  status: RuleStatus;
  titleSize?: string;
}) {
  return (
    <s-stack direction="block" gap="small-200">
      <span
        style={{
          display: "block",
          width: "100%",
          fontWeight: 600,
          fontSize: titleSize,
          color: "#202223",
          overflowWrap: "anywhere",
        }}
      >
        {title}
      </span>
      <span style={{ alignSelf: "flex-start", flexShrink: 0, maxWidth: "none" }}>
        <s-badge tone={STATUS_TONE[status]}>{status.toUpperCase()}</s-badge>
      </span>
    </s-stack>
  );
}
