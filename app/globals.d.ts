declare module "*.css";

import "react";

declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "s-empty-state": React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement> & {
        heading?: string;
      };
      "s-section": React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement> & {
        heading?: string;
        subheading?: string;
        padding?: "base" | "none";
        accessibilityLabel?: string;
      };
      "s-text": React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement> & {
        fontWeight?: "auto" | "base" | "medium" | "semibold" | "bold";
        fontSize?: "auto" | "small" | "base" | "large";
        color?: "auto" | "base" | "subdued" | "critical";
        type?: "strong" | "subdued";
        slot?: string;
      };
      "s-button": React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement> & {
        variant?: "auto" | "primary" | "secondary" | "tertiary";
        tone?: "critical" | "auto" | "neutral";
        icon?: string;
        inlineSize?: "auto" | "fill" | "fit-content";
        loading?: boolean;
        disabled?: boolean;
        href?: string;
        type?: "button" | "reset" | "submit";
        accessibilityLabel?: string;
        slot?: string;
      };
    }
  }
}
