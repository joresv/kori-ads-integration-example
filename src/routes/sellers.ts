import { Router } from "express";
import { config } from "../config.js";
import { kori } from "../kori/client.js";
import { store } from "../store.js";
import { badge, date, html, money, number } from "../views/html.js";
import { problemBox } from "../views/layout.js";
import { action, idempotencyField, idempotencyKeyOf, param, part, screen, text } from "./helpers.js";

export const sellerRoutes = Router();

/** Tikala's sellers (our own data), with their Kori Ads connection read from GET /v1/merchants. */
sellerRoutes.get(
  "/sellers",
  screen(async () => {
    const merchants = new Map<string, any>();
    const loaded = config.hasKey
      ? await part(
          async () => {
            const page = await kori.get("/v1/merchants", { limit: 100 });
            for (const merchant of page.data) merchants.set(merchant.external_merchant_id, merchant);
          },
          () => html``,
        )
      : html``;
    return {
      title: "Sellers",
      active: "/sellers",
      body: html`<h1>Sellers of the Tikala platform</h1>
<p class="lead">These are <em>our</em> sellers, kept in our own data. Each one connects their Facebook account once, through a Kori Ads Connect session; we then keep their <code>mer_…</code> id. We send our own seller id as <code>external_merchant_id</code>.</p>
${loaded}
<table>
  <thead><tr><th>Shop</th><th>Our id (<code>external_merchant_id</code>)</th><th>Kori Ads merchant</th><th>Status</th><th></th></tr></thead>
  <tbody>${store.sellers().map((seller) => {
    const merchant = merchants.get(seller.id);
    const status = merchant?.status ?? (seller.merchantId ? "?" : null);
    const needsConnect = !merchant || merchant.status !== "ACTIVE";
    return html`<tr>
      <td><a href="/sellers/${seller.id}"><b>${seller.shopName}</b></a><br><span class="muted">${seller.ownerName}, ${seller.city}</span></td>
      <td><code>${seller.id}</code></td>
      <td>${merchant ? html`<a href="/merchants/${merchant.id}"><code>${merchant.id}</code></a>` : seller.merchantId ? html`<code>${seller.merchantId}</code>` : html`<span class="muted">not connected</span>`}</td>
      <td>${status ? badge(status) : ""}</td>
      <td>${needsConnect ? html`<form method="post" action="/sellers/${seller.id}/connect">${idempotencyField()}<button>${merchant ? "Reconnect Facebook" : "Connect Facebook"}</button></form>` : html`<a class="button secondary" href="/campaigns/new?merchant_id=${merchant.id}">Create an ad</a>`}</td>
    </tr>`;
  })}</tbody>
</table>
<details class="card"><summary>Add a seller</summary>
<form method="post" action="/sellers" class="form">
  <label>Shop name <input name="shopName" required maxlength="80"></label>
  <label>Owner <input name="ownerName" required maxlength="80"></label>
  <label>City <input name="city" maxlength="80"></label>
  <button>Add</button>
</form></details>`,
    };
  }),
);

sellerRoutes.post(
  "/sellers",
  action(async (req) => {
    const seller = store.addSeller(text(req.body.shopName) || "New shop", text(req.body.ownerName) || "Owner", text(req.body.city));
    return { to: `/sellers/${seller.id}`, notice: "Seller added." };
  }),
);

/**
 * Step 1 of Connect: create a Connect session, then send the seller to its `url`.
 * The `state` is random and kept here: the return must bring it back, or we refuse it (CSRF).
 * A real platform also ties it to the logged-in seller's session, and checks the seller who comes back is that one.
 */
sellerRoutes.post(
  "/sellers/:id/connect",
  screen(async (req) => {
    const seller = store.seller(param(req, "id"));
    if (!seller) return { title: "Unknown seller", body: html`<h1>Unknown seller</h1>` };
    // A resubmitted form sends the same Idempotency-Key: it must send the same body too, so the same state.
    const idempotencyKey = idempotencyKeyOf(req);
    const state = store.stateFor(idempotencyKey);
    try {
      const session = await kori.post("/v1/connect-sessions", {
        json: { external_merchant_id: seller.id, redirect_uri: config.connectReturnUrl, state },
        idempotencyKey,
      });
      store.rememberConnect({ state, idempotencyKey, sellerId: seller.id, sessionId: session.id, createdAt: new Date().toISOString() });
      return {
        title: "Connect Facebook",
        active: "/sellers",
        body: html`<h1>Connect ${seller.shopName} to Facebook</h1>
<p>A Connect session <code>${session.id}</code> was created (${badge(session.status)}, until ${date(session.expires_at)}).
In a real platform the seller's browser is redirected straight to its <code>url</code>; here you click to go on.</p>
<p>The page shows your application's name, never Kori Ads'. ${"With a SANDBOX application, Facebook is simulated: you pick a test ad account and Page."}</p>
<p><a class="button" href="${session.url}">Continue to Facebook →</a></p>
<p class="muted">The link works once, for 15 minutes. The seller comes back to <code>${config.connectReturnUrl}?connect_session_id=…&state=…</code>.</p>`,
      };
    } catch (error) {
      return { title: "Connect Facebook", active: "/sellers", body: html`<h1>Could not start the connection</h1>${problemBox(error)}${redirectHint(error)}` };
    }
  }),
);

/** Step 2 of Connect: the seller is back. Check `state`, then read the session: once COMPLETED it gives the merchant id. */
sellerRoutes.get(
  "/kori/connected",
  screen(async (req) => {
    const sessionId = text(req.query.connect_session_id);
    const state = text(req.query.state);
    const pending = store.takeConnect(state, sessionId);
    if (!pending) {
      return {
        title: "Connection refused",
        body: html`<h1>We refused this return</h1><p>The <code>state</code> does not match a connection we started (or it was already used). A forged or replayed return is refused; start again from <a href="/sellers">the sellers</a>.</p>`,
      };
    }
    const seller = store.seller(pending.sellerId);
    const body = await part(
      () => kori.get(`/v1/connect-sessions/${encodeURIComponent(sessionId)}`),
      (session) => {
        if (session.status === "COMPLETED" && session.merchant_id) {
          store.linkMerchant(pending.sellerId, session.merchant_id);
          return html`<h1>${seller?.shopName ?? "The seller"} is connected</h1>
<p>${badge(session.status)} Kori Ads merchant <a href="/merchants/${session.merchant_id}"><code>${session.merchant_id}</code></a>, kept with our seller <code>${pending.sellerId}</code>. Every later call uses it. The <code>merchant.connected</code> webhook says the same.</p>
<p><a class="button" href="/sellers/${pending.sellerId}">Open the seller's space</a> <a class="button secondary" href="/merchants/${session.merchant_id}">See their Facebook assets</a></p>`;
        }
        return html`<h1>Not connected yet</h1><p>The session is ${badge(session.status)}. ${session.status === "EXPIRED" ? "The link expired: start again." : "The seller did not finish: start again."}</p><p><a class="button" href="/sellers">Back to the sellers</a></p>`;
      },
    );
    return { title: "Connected", active: "/sellers", body };
  }),
);

/** The seller's own space, as a seller of the platform sees it: plain words, their ads and what they brought. */
sellerRoutes.get(
  "/sellers/:id",
  screen(async (req) => {
    const seller = store.seller(param(req, "id"));
    if (!seller) return { title: "Unknown seller", body: html`<h1>Unknown seller</h1>` };
    const header = html`<p class="muted">Seller view — what ${seller.ownerName} sees in their Tikala back office.</p><h1>${seller.shopName}</h1>`;
    if (!seller.merchantId) {
      return {
        title: seller.shopName,
        active: "/sellers",
        body: html`${header}<div class="card"><h2>Advertise on Facebook and Instagram</h2><p>Link your Facebook account once; then create ads for your products from here.</p>
<form method="post" action="/sellers/${seller.id}/connect">${idempotencyField()}<button>Connect my Facebook account</button></form></div>`,
      };
    }
    const merchantId = seller.merchantId;
    const content = await part(
      async () => {
        const merchant = await kori.get(`/v1/merchants/${merchantId}`);
        const campaigns = await kori.get("/v1/campaigns", { merchant_id: merchantId, limit: 20 });
        const ids = campaigns.data.map((campaign: any) => campaign.id);
        const totals = ids.length ? await kori.get("/v1/insights/campaigns", { campaign_ids: ids.join(",") }) : { data: [] };
        return { merchant, campaigns, totals: new Map<string, any>(totals.data.map((row: any) => [row.campaign_id, row])) };
      },
      ({ merchant, campaigns, totals }) => html`
${merchant.status !== "ACTIVE" ? html`<div class="problem"><h3>Your Facebook link stopped working</h3><p>Facebook no longer accepts it (${badge(merchant.status)}). Connect again to keep your ads running.</p><form method="post" action="/sellers/${seller.id}/connect">${idempotencyField()}<button>Connect again</button></form></div>` : ""}
<p><a class="button" href="/campaigns/new?merchant_id=${merchantId}">Create an ad</a></p>
<h2>My ads</h2>
${campaigns.data.length === 0 ? html`<p class="muted">No ad yet.</p>` : html`<table><thead><tr><th>Ad</th><th>State</th><th>Budget</th><th>Spent</th><th>Results</th><th>Cost per result</th></tr></thead><tbody>
${campaigns.data.map((campaign: any) => {
  const row = totals.get(campaign.id);
  return html`<tr><td><a href="/campaigns/${campaign.id}">${campaign.name}</a></td><td>${badge(campaign.state)}</td>
  <td>${money(campaign.budget?.amount, campaign.currency)} ${campaign.budget?.kind === "DAILY" ? "/ day" : ""}</td>
  <td>${money(row?.totals?.spend, campaign.currency)}</td><td>${number(row?.totals?.results)}</td><td>${money(row?.totals?.cost_per_result, campaign.currency)}</td></tr>`;
})}</tbody></table>`}
<p class="muted">Totals since publication, from <code>GET /v1/insights/campaigns</code> (one call for every campaign of the list).</p>`,
    );
    return { title: seller.shopName, active: "/sellers", body: html`${header}${content}` };
  }),
);

function redirectHint(error: unknown) {
  if (error && typeof error === "object" && "code" in error && error.code === "merchant_connect.redirect_uri_not_allowed") {
    return html`<p>Add <code>${config.connectReturnUrl}</code> to your application's return addresses in the Kori Ads console (exactly), then try again.</p>`;
  }
  return html``;
}
