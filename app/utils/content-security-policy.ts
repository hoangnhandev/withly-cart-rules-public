/**
 * Shopify's document response sets Content-Security-Policy to frame-ancestors
 * only. That directive decides who may embed this app. It does not restrict
 * scripts, connections, images, or frames, so the Crisp widget is already
 * allowed and the header is left unchanged.
 *
 * If a response also sets a fetch directive (script-src, connect-src, and so
 * on), append the Crisp hosts that directive would otherwise block. frame-ancestors
 * is never rewritten.
 */

const CRISP_HTTPS_HOSTS = [
  "https://client.crisp.chat",
  "https://*.crisp.chat",
  "https://image.crisp.chat",
  "https://storage.crisp.chat",
] as const;

const CRISP_CONNECT_HOSTS = [
  ...CRISP_HTTPS_HOSTS,
  "wss://client.relay.crisp.chat",
] as const;

const CRISP_SCRIPT_HOSTS = [
  "https://client.crisp.chat",
  "https://*.crisp.chat",
] as const;

const CRISP_SOURCES_BY_DIRECTIVE: Record<string, readonly string[]> = {
  "default-src": CRISP_CONNECT_HOSTS,
  "script-src": CRISP_SCRIPT_HOSTS,
  "script-src-elem": CRISP_SCRIPT_HOSTS,
  "style-src": CRISP_SCRIPT_HOSTS,
  "style-src-elem": CRISP_SCRIPT_HOSTS,
  "img-src": CRISP_HTTPS_HOSTS,
  "font-src": CRISP_SCRIPT_HOSTS,
  "connect-src": CRISP_CONNECT_HOSTS,
  "frame-src": CRISP_SCRIPT_HOSTS,
  "child-src": CRISP_SCRIPT_HOSTS,
  "media-src": CRISP_HTTPS_HOSTS,
  "worker-src": [...CRISP_SCRIPT_HOSTS, "blob:"],
};

interface PolicyDirective {
  name: string;
  value: string;
}

function parsePolicy(policy: string): PolicyDirective[] {
  return policy
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map((part) => {
      const space = part.search(/\s/);
      if (space === -1) {
        return { name: part, value: "" };
      }
      return {
        name: part.slice(0, space),
        value: part.slice(space + 1).trim(),
      };
    });
}

function serializePolicy(directives: PolicyDirective[]): string {
  return `${directives
    .map((directive) =>
      directive.value ? `${directive.name} ${directive.value}` : directive.name,
    )
    .join("; ")};`;
}

export function applyCrispContentSecurityPolicy(headers: Headers): void {
  const existing = headers.get("Content-Security-Policy");
  if (!existing) return;

  const directives = parsePolicy(existing);
  let changed = false;

  for (const directive of directives) {
    const sources = CRISP_SOURCES_BY_DIRECTIVE[directive.name.toLowerCase()];
    if (!sources) continue;

    const tokens = directive.value.split(/\s+/).filter((token) => token.length > 0);
    for (const source of sources) {
      if (!tokens.includes(source)) {
        tokens.push(source);
        changed = true;
      }
    }
    directive.value = tokens.join(" ");
  }

  if (!changed) return;
  headers.set("Content-Security-Policy", serializePolicy(directives));
}
