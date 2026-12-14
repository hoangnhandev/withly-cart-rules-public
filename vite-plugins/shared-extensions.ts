import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";

/** App code imports shared extension sources as `virtual:cart-ext/<extension>/<path>`. */
export const SHARED_EXTENSIONS_PREFIX = "virtual:cart-ext/";

const SOURCE_EXTENSIONS = [".ts", ".tsx", ".js"];

/**
 * The admin preview, onboarding checks and "Test a cart" simulation run the very same code that compiles to the
 * Shopify Functions (extensions/cart-checkout-validation, extensions/tier-discount). Importing those files by
 * path puts module URLs under `/extensions/...` in the browser during `shopify app dev`, and the CLI dev proxy
 * routes every `/extensions/*` request to its own extension server, which answers 404. The admin page then
 * never hydrates (the new-rule form stays disabled). Serving the same files through virtual ids keeps every
 * URL under `/@id/`, which the proxy leaves to Vite. Relative imports inside those files (`./buyer-message`,
 * `../generated/api`) are mapped to virtual ids too, so nothing in the chain falls back to `/extensions/`.
 * Builds inline the same source, so production output does not change.
 *
 * No NUL prefix on the ids: Vite's esbuild transform skips ids that contain `\0`, and these are TypeScript.
 */
export function sharedExtensionsPlugin(root = process.cwd()): Plugin {
  const extensionsDir = path.resolve(root, "extensions");

  const toFile = (rel: string) => path.resolve(extensionsDir, rel);
  const withExtension = (rel: string): string | null => {
    if (path.posix.extname(rel) && existsSync(toFile(rel))) return rel;
    for (const ext of SOURCE_EXTENSIONS) {
      if (existsSync(toFile(rel + ext))) return rel + ext;
    }
    return null;
  };

  return {
    name: "cart-shared-extensions",
    enforce: "pre",
    resolveId(source, importer) {
      let rel: string | null = null;
      if (source.startsWith(SHARED_EXTENSIONS_PREFIX)) {
        rel = source.slice(SHARED_EXTENSIONS_PREFIX.length);
      } else if (importer?.startsWith(SHARED_EXTENSIONS_PREFIX) && source.startsWith(".")) {
        const importerRel = importer.slice(SHARED_EXTENSIONS_PREFIX.length).split("?")[0];
        rel = path.posix.join(path.posix.dirname(importerRel), source);
      }
      if (rel === null) return null;
      const resolved = withExtension(rel);
      if (!resolved || resolved.startsWith("..")) return null;
      return `${SHARED_EXTENSIONS_PREFIX}${resolved}`;
    },
    load(id) {
      if (!id.startsWith(SHARED_EXTENSIONS_PREFIX)) return null;
      const file = toFile(id.slice(SHARED_EXTENSIONS_PREFIX.length).split("?")[0]);
      this.addWatchFile(file);
      return readFileSync(file, "utf8");
    },
  };
}
