const EMBEDDED_LINKS = [
  { href: "/app/faq", label: "FAQ" },
  { href: "/app/privacy", label: "Privacy Policy" },
  { href: "/app/terms", label: "Terms of Service" },
];

/**
 * In-app legal links. App Bridge `s-link` only navigates embedded `/app` routes.
 * A placeholder href or `target="_blank"` leaves the control inert.
 */
export function ContextualFooter() {
  return (
    <footer
      aria-label="Legal links"
      style={{
        display: "flex",
        alignItems: "center",
        color: "#6d7175",
        fontSize: "12px",
        gap: "8px",
        justifyContent: "center",
        margin: "20px auto 0",
        maxWidth: "968px",
        padding: "0 20px 24px",
      }}
    >
      {EMBEDDED_LINKS.map(({ href, label }, index) => (
        <span key={href}>
          {index > 0 && <span aria-hidden="true"> · </span>}
          <s-link href={href}>{label}</s-link>
        </span>
      ))}
    </footer>
  );
}

export default ContextualFooter;
