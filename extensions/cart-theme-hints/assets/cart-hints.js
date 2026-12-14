/*
 * Withly Cart Rules: storefront cart-line hints (display only; the Functions enforce).
 * Same matching and copy as the checkout cart-line extension. Rules come from the
 * app-owned metafield printed by the block/embed. Never calls the app server.
 *
 * Updates: after the theme re-renders its cart (Dawn innerHTML, Horizon morph) we
 * read each row's variant + quantity straight from the new DOM and recompute; the
 * variant -> product map comes from Liquid and from the theme's own cart payloads
 * (Dawn pub/sub cartUpdate, Horizon shopify:cart:lines-update). /cart.js is read
 * only when a row's variant is unknown (e.g. a new product added in the drawer).
 */
/* global PUB_SUB_EVENTS */
(function (W) {
  "use strict";
  var isInt = function (n) { return typeof n === "number" && isFinite(n) && Math.floor(n) === n; };
  var isEntry = function (e) { return !!e && typeof e === "object" && isInt(e.m) && e.m >= 1 && isInt(e.x) && e.x >= 1; };

  /** Variant rule first, else the product rule (as in the validation Function). */
  function entryFor(rules, variantId, productId) {
    if (!rules || typeof rules !== "object") return null;
    var keys = ["v" + variantId, "p" + productId];
    for (var i = 0; i < keys.length; i++) if (isEntry(rules[keys[i]])) return rules[keys[i]];
    return null;
  }

  /** { kind, tone, vars } or null. kind names match the locale keys. */
  function message(e, q) {
    if (!e || !isInt(q) || q < 1) return null;
    if (q < e.m) return { kind: "minimum", tone: "warning", vars: { min: e.m, more: e.m - q } };
    if (e.x > 1 && q % e.x !== 0) {
      var lower = q - (q % e.x);
      var higher = lower + e.x;
      return lower >= e.m
        ? { kind: "multiple", tone: "warning", vars: { multiple: e.x, lower: lower, higher: higher } }
        : { kind: "multiple_no_lower", tone: "warning", vars: { multiple: e.x, higher: higher } };
    }
    var next = null, cur = null, t = Array.isArray(e.t) ? e.t : [];
    for (var i = 0; i < t.length; i++) {
      if (!Array.isArray(t[i]) || !(t[i][0] >= 1) || !(t[i][1] > 0)) continue;
      if (t[i][0] > q) { if (!next || t[i][0] < next[0]) next = t[i]; }
      else if (!cur || t[i][0] > cur[0]) cur = t[i];
    }
    if (next) return { kind: "next_tier", tone: "info", vars: { more: next[0] - q, percent: next[1] } };
    if (cur) return { kind: "tier_applied", tone: "success", vars: { percent: cur[1] } };
    return null;
  }

  function format(tpl, vars) {
    return String(tpl || "").replace(/%(\w+)%/g, function (m, k) { return k in vars ? String(vars[k]) : m; });
  }

  var api = (W.WithlyCartHints = W.WithlyCartHints || {});
  api.entryFor = entryFor;
  api.message = message;
  api.format = format;

  var doc = W.document;
  if (!doc || api.started) return;

  function readJSON(sel) {
    var el = doc.querySelector(sel);
    try { return el ? JSON.parse(el.textContent) : null; } catch (err) { return null; }
  }
  var mirror = readJSON("[data-wcr-rules]");
  var rules = mirror && mirror.r;
  if (!rules || typeof rules !== "object") return;
  api.started = true;
  var copy = readJSON("[data-wcr-copy]") || {};
  var products = {}; // variant id -> product id
  function learn(items) {
    (Array.isArray(items) ? items : [items]).forEach(function (it) {
      if (it && it.variant_id && it.product_id) products[String(it.variant_id)] = it.product_id;
    });
  }
  (readJSON("[data-wcr-lines]") || []).forEach(function (l) { products[String(l[0])] = l[1]; });

  var ROWS = "tr.cart-item[id^='CartItem-'], tr.cart-item[id^='CartDrawer-Item-'], .cart-items__table-row[data-key]";
  var DRAWER = "cart-drawer, cart-drawer-component, #CartDrawer, #cart-drawer";
  var WATCH = "cart-items, cart-drawer, cart-drawer-items, #main-cart-items, cart-items-component, cart-drawer-component";

  /** Dawn (#CartItem-N / #CartDrawer-Item-N) and Horizon (.cart-items__table-row[data-key]) rows. */
  function readRows() {
    var out = [], els = doc.querySelectorAll(ROWS);
    for (var i = 0; i < els.length; i++) {
      var row = els[i];
      var input = row.querySelector("input.quantity__input, input[name='updates[]']");
      var variant = (input && input.getAttribute("data-quantity-variant-id")) ||
        String(row.getAttribute("data-key") || "").split(":")[0];
      var qty = input ? parseInt(input.value || input.getAttribute("value"), 10) : NaN;
      if (!variant || !isInt(qty)) continue;
      out.push({
        row: row,
        cell: row.querySelector(".cart-item__details, .cart-items__details") || row,
        variant: variant,
        quantity: qty,
        page: !row.closest(DRAWER),
      });
    }
    return out;
  }

  function hintEl(msg) {
    var el = doc.createElement("p");
    el.className = "wcr-hint";
    el.setAttribute("data-wcr-hint", "");
    var s = doc.createElement("span");
    s.className = "wcr-hint__msg";
    s.setAttribute("data-wcr-tone", msg.tone);
    s.textContent = format(copy[msg.kind], msg.vars);
    el.appendChild(s);
    return el;
  }

  var observer = null, timer = 0, seq = 0;

  function render() {
    var rows = readRows();
    var unknown = rows.some(function (r) { return !(r.variant in products); });
    if (unknown) return fetchCart();
    var inline = 0, pageRows = 0;
    rows.forEach(function (r) {
      var old = r.row.querySelectorAll("[data-wcr-hint]");
      for (var j = 0; j < old.length; j++) old[j].remove();
      var msg = message(entryFor(rules, r.variant, products[r.variant]), r.quantity);
      if (msg) r.cell.appendChild(hintEl(msg));
      if (r.page) pageRows++;
      if (msg) inline++;
    });
    var lists = doc.querySelectorAll("[data-wcr-list]");
    for (var k = 0; k < lists.length; k++) {
      var box = lists[k].closest("[data-wcr-hints]");
      if (!box) continue;
      // Rows understood: the hints sit under their lines, so the summary list stays hidden.
      // No cart-page rows understood (unknown theme): keep the server-rendered list as it is.
      if (pageRows) box.hidden = true;
      else box.hidden = !lists[k].querySelector(".wcr-hint");
    }
    if (observer) observer.takeRecords(); // ignore our own DOM changes
    api.lastRender = { rows: rows.length, pageRows: pageRows, inline: inline };
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(render, 30); // coalesce one theme re-render into one pass
  }

  function fetchCart() {
    var mine = ++seq;
    var root = (W.Shopify && W.Shopify.routes && W.Shopify.routes.root) || "/";
    return W.fetch(root + "cart.js", { credentials: "same-origin", headers: { Accept: "application/json" } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (cart) {
        if (mine !== seq || !cart || !Array.isArray(cart.items)) return;
        learn(cart.items);
        // Variants still unknown after a fresh cart read have no product id: treat as no rule.
        readRows().forEach(function (r) { if (!(r.variant in products)) products[r.variant] = 0; });
        render();
      })
      .catch(function () {});
  }
  api.refresh = schedule;

  function start() {
    render();
    if (W.MutationObserver) {
      observer = new W.MutationObserver(function (records) { if (records.length) schedule(); });
      var targets = doc.querySelectorAll(WATCH);
      for (var i = 0; i < targets.length; i++) observer.observe(targets[i], { childList: true, subtree: true });
    }
    // Dawn: pub/sub cartUpdate carries the /cart/change (full cart) or /cart/add (item) response.
    if (typeof W.subscribe === "function" && typeof PUB_SUB_EVENTS !== "undefined" && PUB_SUB_EVENTS.cartUpdate) {
      W.subscribe(PUB_SUB_EVENTS.cartUpdate, function (e) {
        var data = e && e.cartData;
        if (data) learn(data.items || data);
        schedule();
      });
    }
    // Horizon (and themes on Shopify's standard events): the promise resolves with the cart items.
    doc.addEventListener("shopify:cart:lines-update", function (e) {
      if (e && e.promise && e.promise.then) {
        e.promise.then(function (res) { learn(res && res.detail && res.detail.items); schedule(); }, function () {});
      }
    }, true);
    ["cart:updated", "cart:refresh", "cart:change", "cart:update"].forEach(function (ev) { doc.addEventListener(ev, schedule); });
  }
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", start);
  else start();
})(typeof window !== "undefined" ? window : this);
