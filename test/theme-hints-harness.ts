/**
 * Test harness for extensions/cart-theme-hints: renders the real Liquid block/embed with
 * liquidjs (Shopify-style `t` filter and global objects) and runs the real asset in jsdom.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { JSDOM } from "jsdom";
import { Liquid, type TagToken, type TopLevelToken } from "liquidjs";

const ext = resolve(__dirname, "../extensions/cart-theme-hints");
const locale = JSON.parse(readFileSync(resolve(ext, "locales/en.default.json"), "utf8"));
export const asset = readFileSync(resolve(ext, "assets/cart-hints.js"), "utf8");

const engine = new Liquid({ root: [resolve(ext, "snippets")], extname: ".liquid", strictFilters: true });
engine.registerFilter("t", (key: string, ...args: [string, unknown][]) => {
  let s: string = key.split(".").reduce((o: Record<string, unknown>, k) => o?.[k] as Record<string, unknown>, locale) as unknown as string;
  for (const [k, v] of args) s = s.replace(new RegExp(`\\{\\{\\s*${k}\\s*\\}\\}`, "g"), String(v));
  return s;
});
engine.registerTag("schema", {
  parse(_tok: TagToken, remain: TopLevelToken[]) {
    while (remain.length) {
      const t = remain.shift() as TagToken;
      if (t.name === "endschema") return;
    }
  },
  render() {
    return "";
  },
});

export interface Line {
  product_id: number;
  variant_id: number;
  quantity: number;
  key?: string;
  title: string;
}

export const mirror = { v: 1, r: { p100: { m: 12, x: 6, t: [[24, 10]] } } };

async function renderFile(file: string, lines: Line[], mirrorValue: unknown = mirror): Promise<string> {
  const items = lines.map((l) => ({ ...l, key: l.key ?? `${l.variant_id}:k`, product: { title: l.title } }));
  const shop = { metafields: { $app: { checkout_rules: mirrorValue ? { value: mirrorValue } : null } } };
  return engine.parseAndRender(
    readFileSync(resolve(ext, file), "utf8"),
    { block: { shopify_attributes: "", settings: { heading: "Order rules" } } },
    { globals: { shop, cart: { items } } },
  );
}
export const renderBlock = (lines: Line[], m?: unknown) => renderFile("blocks/cart-hints.liquid", lines, m);
export const renderEmbed = (lines: Line[], m?: unknown) => renderFile("blocks/cart-hints-embed.liquid", lines, m);

/** Dawn markup: #CartItem-N / #CartDrawer-Item-N rows with .quantity__input[data-quantity-variant-id]. */
export function dawnRows(prefix: "CartItem-" | "CartDrawer-Item-", lines: Line[]): string {
  return lines
    .map(
      (l, i) =>
        `<tr class="cart-item" id="${prefix}${i + 1}"><td class="cart-item__details"><a class="cart-item__name">${l.title}</a></td>` +
        `<td><input class="quantity__input" data-quantity-variant-id="${l.variant_id}" value="${l.quantity}"></td></tr>`,
    )
    .join("");
}
export function dawnPage(lines: Line[], extra: string): string {
  return `<cart-drawer><cart-drawer-items><table><tbody>${dawnRows("CartDrawer-Item-", lines)}</tbody></table></cart-drawer-items></cart-drawer>
<cart-items><div id="main-cart-items"><table><tbody>${dawnRows("CartItem-", lines)}</tbody></table></div></cart-items>${extra}`;
}

/** Horizon markup: .cart-items__table-row[data-key="variant:hash"] with input[name="updates[]"]. */
export function horizonRows(lines: Line[]): string {
  return lines
    .map(
      (l) =>
        `<tr class="cart-items__table-row" id="CartItem-${l.variant_id}:k" data-key="${l.variant_id}:k">` +
        `<td class="cart-items__details"><a class="cart-items__title">${l.title}</a></td>` +
        `<td><input name="updates[]" value="${l.quantity}"></td></tr>`,
    )
    .join("");
}
export function horizonPage(lines: Line[], extra: string): string {
  return `<dialog id="cart-drawer"><cart-drawer-component><cart-items-component data-section-id="d"><table><tbody>${horizonRows(lines)}</tbody></table></cart-items-component></cart-drawer-component></dialog>
<cart-items-component data-section-id="p"><table><tbody id="page-rows">${horizonRows(lines)}</tbody></table></cart-items-component>${extra}`;
}

export interface Page {
  window: JSDOM["window"];
  doc: Document;
  fetches: string[];
  setCart(lines: Line[]): void;
  hint(id: string): string | null;
  wait(ms?: number): Promise<void>;
}

/** Loads the asset into a page; /cart.js answers with the cart set by setCart(). */
export async function loadPage(body: string, before = ""): Promise<Page> {
  const dom = new JSDOM(`<body>${body}</body>`, { runScripts: "outside-only", url: "https://shop.test/cart" });
  const w = dom.window;
  const fetches: string[] = [];
  let cart: Line[] = [];
  (w as unknown as { fetch: unknown }).fetch = async (url: string) => {
    fetches.push(String(url));
    return { ok: true, json: async () => ({ items: cart.map((l) => ({ ...l, product_title: l.title })) }) };
  };
  if (before) w.eval(before);
  w.eval(asset);
  const wait = (ms = 80) => new Promise<void>((r) => setTimeout(r, ms));
  await wait(10);
  return {
    window: w,
    doc: w.document,
    fetches,
    setCart: (lines) => {
      cart = lines;
    },
    hint: (id) => w.document.getElementById(id)?.querySelector("[data-wcr-hint]")?.textContent ?? null,
    wait,
  };
}
