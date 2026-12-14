import { describe, expect, it } from "vitest";
import { JSDOM } from "jsdom";
import {
  dawnPage,
  dawnRows,
  horizonPage,
  horizonRows,
  loadPage,
  mirror,
  renderBlock,
  renderEmbed,
  type Line,
} from "./theme-hints-harness";

const rule = (quantity: number): Line => ({ product_id: 100, variant_id: 1001, quantity, title: "Rule board" });
const plainA: Line = { product_id: 200, variant_id: 2001, quantity: 1, title: "The Collection Snowboard: Hydrogen" };
const plainB: Line = { product_id: 300, variant_id: 3001, quantity: 5, title: "The Videographer Snowboard" };
const MIN5 = "Minimum order is 12. Add 7 more.";
const TIER = "10% wholesale discount applied.";

describe("theme hints Liquid (block / embed)", () => {
  it("H6: a no-rule cart's raw Liquid has no titles, no heading, and every container is hidden", async () => {
    const html = (await renderBlock([plainA, plainB])).replace(/<style>[\s\S]*?<\/style>/g, "");
    for (const text of ["Hydrogen", "Videographer", "Order rules", "wcr-hint__title", "wcr-hints__heading", "<li", "<ul"]) {
      expect(html, text).not.toContain(text);
    }
    const doc = new JSDOM(`<body>${html}</body>`).window.document;
    const top = [...doc.body.children];
    expect(top.length).toBeGreaterThan(0);
    for (const el of top) expect(el.hasAttribute("hidden"), el.outerHTML.slice(0, 60)).toBe(true);
    // Nothing outside the hidden wrapper, and inside it only JSON data for the script (plus the inlined <style>).
    const visible = [...doc.querySelectorAll("body *")].filter((el) => !el.closest("[hidden]"));
    expect(visible).toHaveLength(0);
    expect([...doc.querySelectorAll("[data-wcr-hints] > *")].every((el) => el.tagName === "SCRIPT" || el.tagName === "STYLE")).toBe(true);
    expect(doc.body.textContent!.replace(/<script[\s\S]*?<\/script>/g, "")).not.toMatch(/Snowboard/);
  });

  it("the embed's raw Liquid is a single hidden data container", async () => {
    for (const lines of [[plainA, plainB], [rule(5), plainA]]) {
      const doc = new JSDOM(`<body>${await renderEmbed(lines)}</body>`).window.document;
      expect(doc.body.children).toHaveLength(1);
      expect(doc.body.children[0].hasAttribute("hidden")).toBe(true);
      expect([...doc.querySelectorAll("[data-wcr-embed] > *")].every((el) => el.tagName === "SCRIPT" || el.tagName === "STYLE")).toBe(true);
      expect(doc.body.innerHTML).not.toMatch(/Snowboard|Rule board/);
    }
  });

  it("lists only the lines that have a hint, with the checkout copy, hidden until the script decides", async () => {
    const html = await renderBlock([plainA, rule(5), plainB]);
    expect(html.match(/class="wcr-hint"/g)).toHaveLength(1);
    expect(html).toContain(`<span class="wcr-hint__title">Rule board</span>`);
    expect(html).toContain(MIN5);
    expect(html).toContain("Order rules");
    expect(html).not.toMatch(/Hydrogen|Videographer/);
    expect(html).toMatch(/<div class="wcr-hints" hidden /);
  });

  it("renders nothing at all without a rules mirror; the embed only outputs hidden data", async () => {
    expect((await renderBlock([rule(5)], null)).trim()).toBe("");
    expect((await renderEmbed([rule(5)], null)).trim()).toBe("");
    const embed = await renderEmbed([rule(5)]);
    expect(embed).toMatch(/^<div hidden data-wcr-embed/);
    expect(embed).toContain('"minimum": "Minimum order is %min%. Add %more% more."');
    expect(embed).toContain("[[1001,100,5]]");
  });
});

describe("theme hints script: Dawn", () => {
  it("places hints under cart-page and drawer rows and hides the summary list", async () => {
    const lines = [rule(5), plainA];
    const p = await loadPage(dawnPage(lines, await renderBlock(lines)));
    expect(p.hint("CartItem-1")).toBe(MIN5);
    expect(p.hint("CartDrawer-Item-1")).toBe(MIN5);
    expect(p.hint("CartItem-2")).toBeNull();
    expect(p.doc.querySelector<HTMLElement>("[data-wcr-hints]")!.hidden).toBe(true);
    expect(p.fetches).toHaveLength(0);
  });

  it("updates right after the theme re-renders a quantity change, without any extra request", async () => {
    const lines = [rule(5), plainA];
    const p = await loadPage(dawnPage(lines, await renderEmbed(lines)));
    const t0 = Date.now();
    p.doc.querySelector("#main-cart-items tbody")!.innerHTML = dawnRows("CartItem-", [rule(24), plainA]);
    p.doc.querySelector("cart-drawer-items tbody")!.innerHTML = dawnRows("CartDrawer-Item-", [rule(24), plainA]);
    await p.wait(60);
    expect(p.hint("CartItem-1")).toBe(TIER);
    expect(p.hint("CartDrawer-Item-1")).toBe(TIER);
    expect(Date.now() - t0).toBeLessThan(200);
    expect(p.fetches).toHaveLength(0);
    await p.wait(150);
    expect(p.fetches).toHaveLength(0); // our own DOM writes don't retrigger
  });

  it("learns a newly added product from Dawn's cartUpdate payload (no /cart.js)", async () => {
    const pubsub = `var PUB_SUB_EVENTS = { cartUpdate: "cart-update" }; var subs = {};
      function subscribe(n, cb) { (subs[n] = subs[n] || []).push(cb); }
      function publish(n, d) { (subs[n] || []).forEach(function (cb) { cb(d); }); }`;
    const p = await loadPage(dawnPage([plainA], await renderEmbed([plainA])), pubsub);
    // Dawn product form: /cart/add.js item in cartData, then the drawer is re-rendered.
    p.window.eval(`publish("cart-update", { source: "product-form", cartData: { variant_id: 1001, product_id: 100, quantity: 5 } })`);
    p.doc.querySelector("cart-drawer-items tbody")!.innerHTML = dawnRows("CartDrawer-Item-", [plainA, rule(5)]);
    await p.wait();
    expect(p.hint("CartDrawer-Item-2")).toBe(MIN5);
    expect(p.fetches).toHaveLength(0);
  });

  it("reads /cart.js once when a re-rendered row has an unknown variant", async () => {
    const p = await loadPage(dawnPage([plainA], await renderEmbed([plainA])));
    p.setCart([plainA, rule(5)]);
    p.doc.querySelector("cart-drawer-items tbody")!.innerHTML = dawnRows("CartDrawer-Item-", [plainA, rule(5)]);
    await p.wait(150);
    expect(p.fetches).toEqual(["/cart.js"]);
    expect(p.hint("CartDrawer-Item-2")).toBe(MIN5);
  });
});

describe("theme hints script: Horizon", () => {
  it("places hints in .cart-items__details on page and drawer rows", async () => {
    const lines = [rule(5), plainB];
    const p = await loadPage(horizonPage(lines, await renderBlock(lines)));
    const hints = [...p.doc.querySelectorAll(".cart-items__table-row [data-wcr-hint]")].map((e) => e.textContent);
    expect(hints).toEqual([MIN5, MIN5]);
    expect(p.doc.querySelector<HTMLElement>("[data-wcr-hints]")!.hidden).toBe(true);
  });

  it("updates after a morph and learns new lines from shopify:cart:lines-update", async () => {
    const p = await loadPage(horizonPage([plainB], await renderEmbed([plainB])));
    const ev = new p.window.Event("shopify:cart:lines-update", { bubbles: true }) as Event & { promise?: Promise<unknown> };
    ev.promise = Promise.resolve({ cart: {}, detail: { items: [{ variant_id: 1001, product_id: 100, quantity: 24 }] } });
    p.doc.querySelector("cart-items-component")!.dispatchEvent(ev);
    p.doc.querySelector("#page-rows")!.innerHTML = horizonRows([plainB, rule(24)]);
    await p.wait();
    expect(p.doc.querySelector('#page-rows [data-key="1001:k"] [data-wcr-hint]')?.textContent).toBe(TIER);
    expect(p.fetches).toHaveLength(0);
  });
});

describe("theme hints script: unknown theme", () => {
  it("keeps the server-rendered list and adds nothing else", async () => {
    const lines = [rule(5), plainA];
    const p = await loadPage(`<main><div class="my-cart">Rule board x5</div></main>${await renderBlock(lines)}`);
    const box = p.doc.querySelector<HTMLElement>("[data-wcr-hints]")!;
    expect(box.hidden).toBe(false);
    expect(box.querySelector("[data-wcr-list]")!.textContent).toContain(`Rule board ${MIN5}`);
    expect(p.doc.querySelectorAll("[data-wcr-hint]")).toHaveLength(0);
  });

  it("H6: only no-rule lines keeps the block hidden", async () => {
    const p = await loadPage(`<main></main>${await renderBlock([plainA, plainB])}`);
    expect(p.doc.querySelector<HTMLElement>("[data-wcr-hints]")!.hidden).toBe(true);
    expect(p.doc.body.textContent).not.toContain("Videographer");
  });

  it("does nothing when the page has no rules data", async () => {
    const p = await loadPage(dawnPage([rule(5)], ""));
    expect(p.hint("CartItem-1")).toBeNull();
    expect(mirror.r.p100.m).toBe(12);
  });
});
