import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SHARED_EXTENSIONS_PREFIX, sharedExtensionsPlugin } from "../vite-plugins/shared-extensions";

const root = path.resolve(__dirname, "..");

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(name) ? [p] : [];
  });

type PluginHooks = {
  resolveId: (source: string, importer?: string) => string | null;
  load: (this: { addWatchFile: (f: string) => void }, id: string) => string | null;
};
const hooks = () => sharedExtensionsPlugin(root) as unknown as PluginHooks;

describe("no app module imports a path under extensions/", () => {
  // The Shopify CLI dev proxy reserves /extensions/* for its own server and answers 404 for Vite's module
  // URLs there, so the embedded admin page never hydrates. Import through `virtual:cart-ext/...` instead.
  it("every app import of shared extension code goes through virtual:cart-ext/", () => {
    const offenders = walk(path.join(root, "app")).filter((file) =>
      /(from|import\()\s*["'][^"']*extensions\//.test(readFileSync(file, "utf8")),
    );
    expect(offenders).toEqual([]);
  });
});

describe("sharedExtensionsPlugin", () => {
  it("resolves virtual ids, adding the source extension", () => {
    const { resolveId } = hooks();
    expect(resolveId(`${SHARED_EXTENSIONS_PREFIX}cart-checkout-validation/src/run`)).toBe(
      `${SHARED_EXTENSIONS_PREFIX}cart-checkout-validation/src/run.ts`,
    );
    expect(resolveId(`${SHARED_EXTENSIONS_PREFIX}tier-discount/src/run.ts`)).toBe(
      `${SHARED_EXTENSIONS_PREFIX}tier-discount/src/run.ts`,
    );
  });

  it("maps relative imports inside a virtual module to virtual ids, not /extensions/ files", () => {
    const { resolveId } = hooks();
    const importer = `${SHARED_EXTENSIONS_PREFIX}cart-checkout-validation/src/run.ts`;
    expect(resolveId("./buyer-message", importer)).toBe(
      `${SHARED_EXTENSIONS_PREFIX}cart-checkout-validation/src/buyer-message.ts`,
    );
    expect(resolveId("../generated/api", `${SHARED_EXTENSIONS_PREFIX}tier-discount/src/run.ts`)).toBe(
      `${SHARED_EXTENSIONS_PREFIX}tier-discount/generated/api.ts`,
    );
  });

  it("ignores everything else and refuses paths that escape extensions/", () => {
    const { resolveId } = hooks();
    expect(resolveId("./something", path.join(root, "app/domain/onboarding.ts"))).toBeNull();
    expect(resolveId("react")).toBeNull();
    expect(resolveId(`${SHARED_EXTENSIONS_PREFIX}missing/file`)).toBeNull();
    expect(resolveId(`${SHARED_EXTENSIONS_PREFIX}../package.json`)).toBeNull();
    expect(
      resolveId("../../../package.json", `${SHARED_EXTENSIONS_PREFIX}tier-discount/src/run.ts`),
    ).toBeNull();
  });

  it("serves the extension file's exact source and watches it", () => {
    const { load } = hooks();
    const watched: string[] = [];
    const id = `${SHARED_EXTENSIONS_PREFIX}cart-checkout-validation/src/buyer-message.ts`;
    const src = load.call({ addWatchFile: (f) => watched.push(f) }, id);
    expect(src).toBe(
      readFileSync(path.join(root, "extensions/cart-checkout-validation/src/buyer-message.ts"), "utf8"),
    );
    expect(watched[0]).toMatch(/buyer-message\.ts$/);
    expect(load.call({ addWatchFile: () => {} }, "other")).toBeNull();
  });
});

describe("Vite dev module graph of the admin pages", () => {
  let server: ViteDevServer;

  beforeAll(async () => {
    server = await createServer({
      root,
      configFile: false,
      logLevel: "error",
      appType: "custom",
      plugins: [sharedExtensionsPlugin(root)],
      server: { middlewareMode: true, hmr: false, ws: false },
      optimizeDeps: { noDiscovery: true, include: [] },
    });
  });
  afterAll(async () => {
    await server.close();
  });

  async function crawl(entry: string): Promise<string[]> {
    const seen = new Set<string>();
    const visit = async (url: string): Promise<void> => {
      if (seen.has(url)) return;
      seen.add(url);
      // The dev middleware strips the /@id/ prefix before it asks Vite for the module.
      const result = await server.transformRequest(url.replace(/^\/@id\//, ""));
      expect(result, `transform ${url}`).not.toBeNull();
      for (const match of result!.code.matchAll(/(?:from|import\()\s*"(\/[^"]+)"/g)) {
        const next = match[1];
        const isApp = next.startsWith("/app/") || next.startsWith("/@id/virtual:cart-ext/");
        if (isApp) await visit(next);
      }
    };
    await visit(entry);
    return [...seen];
  }

  it.each([
    "/app/components/RulePreview.tsx",
    "/app/domain/onboarding.ts",
    "/app/domain/cart-simulation.ts",
  ])("%s loads with no browser URL under /extensions/", async (entry) => {
    const urls = await crawl(entry);
    expect(urls.filter((u) => u.startsWith("/extensions/"))).toEqual([]);
    expect(urls.some((u) => u.startsWith("/@id/virtual:cart-ext/"))).toBe(true);
  }, 30_000);

  it("the Function run() chain is TypeScript-stripped and nested imports stay virtual", async () => {
    const urls = await crawl("/app/domain/cart-simulation.ts");
    expect(urls).toEqual(
      expect.arrayContaining([
        "/@id/virtual:cart-ext/cart-checkout-validation/src/run.ts",
        "/@id/virtual:cart-ext/cart-checkout-validation/src/buyer-message.ts",
        "/@id/virtual:cart-ext/tier-discount/src/run.ts",
        "/@id/virtual:cart-ext/tier-discount/generated/api.ts",
      ]),
    );
    const run = await server.transformRequest("virtual:cart-ext/tier-discount/src/run.ts");
    expect(run!.code).not.toMatch(/\bimport type\b|:\s*CartOperation/);
  }, 30_000);
});
