import { Router } from "express";
import { kori, KoriProblem } from "../kori/client.js";
import { NEXT_STATUSES, store, type Order, type OrderStatus, type Seller } from "../store.js";
import { badge, date, html, money } from "../views/html.js";
import { action, optional, param, screen, text } from "./helpers.js";

export const orderRoutes = Router();
const CURRENCIES = ["XOF", "XAF", "USD", "EUR", "GHS", "NGN"];
/** A short code, never the buyer's name, phone or address. */
const REASONS = ["buyer_unreachable", "changed_mind", "wrong_address", "out_of_stock", "product_not_as_described"];

/**
 * OPTIONAL. Kori Ads works without it, but Facebook never knows which orders were really delivered.
 * To have the campaigns truly optimised, report each status of an order: POST /v1/order-events.
 */
orderRoutes.get(
  "/orders",
  screen(async () => ({
    title: "Orders",
    active: "/orders",
    body: html`<h1>Orders of Tikala's shops</h1>
<p class="lead"><b>Optional, but it is what makes optimisation possible.</b> Facebook counts clicks and purchases; it does not know which orders were confirmed, delivered, canceled or returned. If you report them with <code>POST /v1/order-events</code>, the audit can flag campaigns whose orders fail, or whose delivered orders bring in less than the ads cost. Without them, campaigns still run, judged on Facebook's figures alone.</p>
<section class="card"><h2>1. A visitor comes from an ad, and buys</h2>
<p>Kori Ads adds <code>utm_source=kori_ads</code>, <code>utm_campaign=cmp_…</code> and <code>utm_content=ad_…</code> to the address of ads to a website. The shop keeps <code>utm_campaign</code> with the order. Open a shop from a campaign's page (“Visit the shop from this ad”), or without a campaign:</p>
<p class="row-actions">${store.sellers().map((seller) => html`<a class="button secondary" href="/shop/${seller.id}">${seller.shopName}</a>`)}</p></section>
<section class="card"><h2>2. Each change of status is reported</h2>${ordersTable()}</section>`,
  })),
);

function ordersTable() {
  const orders = store.orders();
  if (orders.length === 0) return html`<p class="muted">No order yet.</p>`;
  return html`<table><thead><tr><th>Order</th><th>Campaign</th><th>Amount</th><th>Status</th><th>Kori Ads</th><th>Next</th></tr></thead><tbody>
${orders.map((order) => html`<tr>
  <td><b>${order.reference}</b><br><span class="muted">${store.seller(order.sellerId)?.shopName ?? order.sellerId} · ${order.buyerName}</span></td>
  <td>${order.campaignId ? html`<a href="/campaigns/${order.campaignId}"><code>${order.campaignId}</code></a>` : html`<span class="muted">not from an ad</span>`}</td>
  <td>${money(order.amount, order.currency)}</td>
  <td>${badge(order.status)}${order.reason ? html`<br><code>${order.reason}</code>` : ""}<br><span class="muted">${date(order.statusAt)}</span></td>
  <td>${order.reportError ? html`<span class="badge bad">not sent</span><br><code>${order.reportError}</code>
    <form method="post" action="/orders/${order.reference}/report"><button class="secondary">Send again</button></form>` : order.reportedAt ? html`<span class="badge ok">reported</span>` : html`<span class="muted">seller not connected</span>`}</td>
  <td>${nextForm(order)}</td></tr>`)}
</tbody></table>`;
}

function nextForm(order: Order) {
  const next = NEXT_STATUSES[order.status];
  if (next.length === 0) return html`<span class="muted">finished</span>`;
  return html`<form method="post" action="/orders/${order.reference}/status" class="form inline">
  <label>Reason (canceled, returned) <select name="reason"><option value="">none</option>${REASONS.map((reason) => html`<option>${reason}</option>`)}</select></label>
  ${next.map((status) => html`<button class="${status === "CANCELED" || status === "RETURNED" ? "danger" : "secondary"}" name="status" value="${status}">${status}</button>`)}</form>`;
}

/** The seller's shop, where an ad sends people: it keeps the campaign of the address with the order. */
orderRoutes.get(
  "/shop/:id",
  screen(async (req) => {
    const seller = store.seller(param(req, "id"));
    if (!seller) return { title: "Unknown shop", body: html`<h1>Unknown shop</h1>` };
    const campaignId = campaignOf(req.query.utm_campaign);
    return {
      title: seller.shopName,
      active: "/orders",
      body: html`<p class="muted">What a buyer sees — the seller's own shop, not Kori Ads.</p><h1>${seller.shopName}</h1>
<p class="notice">${campaignId ? html`This visitor came from the ad campaign <code>${campaignId}</code> (<code>utm_campaign</code>).` : "This visitor did not come from an ad: no utm_campaign in the address."}</p>
<form method="post" action="/shop/${seller.id}/orders" class="form card">
  <input type="hidden" name="utm_campaign" value="${campaignId ?? ""}">
  <label>Your name <input name="buyer" required maxlength="80" value="Fatou (test buyer)"></label>
  <label>Price <input name="amount" type="number" required min="1" step="any" value="15000"></label>
  <label>Currency (the ad account's, so that sales and ad spend compare) <select name="currency">${CURRENCIES.map((currency) => html`<option ${currency === (seller.city === "Douala" ? "XAF" : "XOF") ? "selected" : ""}>${currency}</option>`)}</select></label>
  <button>Order, pay on delivery</button>
</form>`,
    };
  }),
);

orderRoutes.post(
  "/shop/:id/orders",
  action(async (req) => {
    const seller = store.seller(param(req, "id"));
    if (!seller) throw new Error("Unknown shop.");
    const amount = Math.round(Number(req.body.amount) * 100); // ×100, whatever the currency
    if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error("The price must be more than zero.");
    const currency = CURRENCIES.includes(text(req.body.currency)) ? text(req.body.currency) : "XOF";
    const order = store.addOrder({ sellerId: seller.id, buyerName: text(req.body.buyer) || "Buyer", campaignId: campaignOf(req.body.utm_campaign), amount, currency });
    return { to: "/orders", notice: await report(order, seller) };
  }),
);

orderRoutes.post(
  "/orders/:reference/status",
  action(async (req) => {
    const status = text(req.body.status) as OrderStatus;
    const failed = status === "CANCELED" || status === "RETURNED";
    const order = store.moveOrder(param(req, "reference"), status, failed ? (optional(req.body.reason) ?? null) : null);
    if (!order) throw new Error("This order cannot take that status.");
    return { to: "/orders", notice: await report(order, store.seller(order.sellerId)) };
  }),
);

orderRoutes.post(
  "/orders/:reference/report",
  action(async (req) => {
    const order = store.order(param(req, "reference"));
    if (!order) throw new Error("Unknown order.");
    return { to: "/orders", notice: await report(order, store.seller(order.sellerId)) };
  }),
);

/**
 * Reports the order's current status. A failure never blocks the shop: the order stays, and the report is sent again later.
 * Safe to repeat: for Kori Ads the newest `occurred_at` wins. The buyer's name, phone and address are never sent.
 */
async function report(order: Order, seller: Seller | undefined): Promise<string> {
  if (!seller?.merchantId) return `Order ${order.reference} is ${order.status}. Not reported: the seller has not connected Facebook.`;
  try {
    await kori.post("/v1/order-events", {
      json: {
        merchant_id: seller.merchantId,
        order: order.reference,
        status: order.status,
        amount: order.amount,
        currency: order.currency,
        occurred_at: order.statusAt,
        ...(order.reason ? { reason: order.reason } : {}),
        ...(order.campaignId ? { campaign_id: order.campaignId } : {}),
      },
    });
    store.markReported(order.reference, null);
    return `Order ${order.reference} is ${order.status}, and Kori Ads knows it.`;
  } catch (error) {
    store.markReported(order.reference, error instanceof KoriProblem ? error.code : "not_reachable");
    return `Order ${order.reference} is ${order.status} here, but Kori Ads did not take the report: see the API call below, then “Send again”.`;
  }
}

/** The address is typed by anyone: only something shaped like a campaign id is kept. */
function campaignOf(value: unknown): string | null {
  const id = text(value);
  return /^cmp_[0-9a-f]{32}$/.test(id) ? id : null;
}
