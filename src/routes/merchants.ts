import { Router } from "express";
import { kori } from "../kori/client.js";
import { store } from "../store.js";
import { badge, date, html, number } from "../views/html.js";
import { pager } from "../views/layout.js";
import { action, idempotencyField, idempotencyKeyOf, list, optional, param, part, screen, text } from "./helpers.js";

export const merchantRoutes = Router();

/** GET /v1/merchants: cursor pagination (`limit`, `starting_after`) and a status filter. */
merchantRoutes.get(
  "/merchants",
  screen(async (req) => {
    const params = { status: optional(req.query.status), limit: optional(req.query.limit) ?? "10", starting_after: optional(req.query.starting_after) };
    const table = await part(
      () => kori.get("/v1/merchants", params),
      (page) => html`<table>
  <thead><tr><th>Merchant</th><th>Our seller</th><th>Status</th><th>Default ad account / Page</th><th>Connected</th></tr></thead>
  <tbody>${page.data.map(
    (merchant: any) => html`<tr>
    <td><a href="/merchants/${merchant.id}"><code>${merchant.id}</code></a><br><span class="muted">${merchant.environment}</span></td>
    <td>${store.seller(merchant.external_merchant_id)?.shopName ?? ""} <code>${merchant.external_merchant_id}</code></td>
    <td>${badge(merchant.status)}</td>
    <td><code>${merchant.default_ad_account_id ?? "—"}</code><br><code>${merchant.default_page_id ?? "—"}</code></td>
    <td>${date(merchant.connected_at)}</td></tr>`,
  )}</tbody></table>
  ${page.data.length === 0 ? html`<p class="muted">No merchant yet: <a href="/sellers">connect a seller</a>.</p>` : ""}
  ${pager("/merchants", params, page)}`,
    );
    return {
      title: "Merchants",
      active: "/merchants",
      body: html`<h1>Merchants</h1>
<p class="lead">The sellers connected to Facebook through Kori Ads, as Kori Ads knows them.</p>
<form method="get" class="filters">
  <label>Status <select name="status">${["", "ACTIVE", "DISCONNECTED", "TOKEN_INVALID"].map((value) => html`<option value="${value}" ${params.status === value ? "selected" : ""}>${value || "all"}</option>`)}</select></label>
  <label>Per page <select name="limit">${["2", "10", "50", "100"].map((value) => html`<option ${params.limit === value ? "selected" : ""}>${value}</option>`)}</select></label>
  <button class="secondary">Filter</button>
</form>
${table}`,
    };
  }),
);

/** One merchant and the Facebook assets Kori Ads keeps for them (refreshed every 6 hours: reading them costs no Facebook call). */
merchantRoutes.get(
  "/merchants/:id",
  screen(async (req) => {
    const id = encodeURIComponent(param(req, "id"));
    const merchant = await kori.get(`/v1/merchants/${id}`);
    const assets = async (path: string) => (await kori.get(`/v1/merchants/${id}/${path}`)).data as any[];
    const accounts = await part(
      () => assets("ad-accounts"),
      (rows) => html`<table><thead><tr><th>Ad account</th><th>Currency / time zone</th><th>Health</th><th>Can run ads</th></tr></thead><tbody>
${rows.map((row) => html`<tr><td>${row.name}<br><code>${row.id}</code></td><td>${row.currency} · ${row.timezone}</td><td>${badge(row.health)}</td><td>${row.active ? "yes" : "no"}</td></tr>`)}
</tbody></table>`,
    );
    const pages = await part(() => assets("pages"), (rows) => profiles(rows));
    const instagram = await part(() => assets("instagram-accounts"), (rows) => profiles(rows));
    const whatsapp = await part(() => assets("whatsapp-numbers"), (rows) => simpleList(rows));
    const pixels = await part(
      () => assets("pixels"),
      (rows) => html`<table><thead><tr><th>Pixel</th><th>Ad account</th><th>Last event</th><th></th></tr></thead><tbody>
${rows.map((row) => html`<tr><td>${row.name}<br><code>${row.id}</code></td><td><code>${row.ad_account_id}</code></td><td>${date(row.last_fired_at)}</td>
<td><a href="/merchants/${merchant.id}/pixels/${row.id}/health">Test it</a></td></tr>`)}
</tbody></table>
<form method="post" action="/merchants/${merchant.id}/pixels/selection" class="form inline">
  <label>Choose the pixels to use <select name="pixel_ids" multiple size="${Math.min(4, Math.max(rows.length, 1))}">${rows.map((row) => html`<option value="${row.id}">${row.name} (${row.id})</option>`)}</select></label>
  <button class="secondary">Choose</button>
</form>`,
    );
    const chosen = await part(() => kori.get(`/v1/merchants/${id}/pixel`), (value) => html`<details><summary>The chosen pixel (<code>GET …/pixel</code>)</summary><pre>${JSON.stringify(value, null, 2)}</pre></details>`);
    const seller = store.seller(merchant.external_merchant_id);
    return {
      title: merchant.id,
      active: "/merchants",
      body: html`<h1>Merchant <code>${merchant.id}</code> ${badge(merchant.status)}</h1>
<p>Our seller: ${seller ? html`<a href="/sellers/${seller.id}">${seller.shopName}</a>` : html`<code>${merchant.external_merchant_id}</code>`} · ${merchant.environment} · connected ${date(merchant.connected_at)} · Facebook user <code>${merchant.meta_user_id ?? "—"}</code></p>
<p>Facebook access until <b>${merchant.token_expires_at ? date(merchant.token_expires_at) : "no end date"}</b> (<code>merchant.token_expiring</code> warns 7 days ahead) · <a href="/merchants/${merchant.id}/credits">campaign credits</a></p>
<p>Permissions granted: ${(merchant.granted_scopes ?? []).map((scope: string) => html`<code>${scope}</code> `)}</p>
<section class="card"><h2>Ad accounts</h2>${accounts}</section>
<section class="grid3">
  <div class="card"><h2>Pages</h2>${pages}</div>
  <div class="card"><h2>Instagram accounts</h2>${instagram}</div>
  <div class="card"><h2>WhatsApp numbers</h2>${whatsapp}</div>
</section>
<section class="card"><h2>Defaults</h2>
<p>Ad account <code>${merchant.default_ad_account_id ?? "—"}</code>, Page <code>${merchant.default_page_id ?? "—"}</code>.</p>
<form method="post" action="/merchants/${merchant.id}/defaults" class="form inline">
  <label>Ad account id <input name="ad_account_id" placeholder="act_…"></label>
  <label>Page id <input name="page_id" placeholder="Page id"></label>
  <button class="secondary">Change the defaults</button>
</form></section>
<section class="card"><h2>Pixels</h2>${pixels}${chosen}
<form method="post" action="/merchants/${merchant.id}/pixels" class="form inline">${idempotencyField()}
  <label>Ad account id <input name="ad_account_id" required value="${merchant.default_ad_account_id ?? ""}"></label>
  <label>Name <input name="name" required value="${seller?.shopName ?? "Shop"} pixel"></label>
  <button class="secondary">Create a pixel</button>
</form></section>
<section class="card danger"><h2>Disconnect</h2>
<p>Ends the connection at once: the merchant's campaigns are paused at Facebook and their media erased. To use them again: a new Connect session.</p>
<form method="post" action="/merchants/${merchant.id}/disconnect" onsubmit="return confirm('Disconnect this merchant?')"><button class="danger">Disconnect the merchant</button></form>
</section>`,
    };
  }),
);

merchantRoutes.get(
  "/merchants/:id/pixels/:pixel/health",
  screen(async (req) => {
    const health = await kori.get(`/v1/merchants/${encodeURIComponent(param(req, "id"))}/pixels/${encodeURIComponent(param(req, "pixel"))}/health`);
    return { title: "Pixel health", active: "/merchants", body: html`<h1>Pixel ${param(req, "pixel")}</h1><pre>${JSON.stringify(health, null, 2)}</pre><p><a href="/merchants/${param(req, "id")}">← Merchant</a></p>` };
  }),
);

merchantRoutes.post(
  "/merchants/:id/defaults",
  action(async (req) => {
    const body: Record<string, string> = {};
    if (optional(req.body.ad_account_id)) body.ad_account_id = text(req.body.ad_account_id);
    if (optional(req.body.page_id)) body.page_id = text(req.body.page_id);
    await kori.patch(`/v1/merchants/${encodeURIComponent(param(req, "id"))}/defaults`, body);
    return { to: `/merchants/${param(req, "id")}`, notice: "Defaults changed." };
  }),
);

merchantRoutes.post(
  "/merchants/:id/pixels",
  action(async (req) => {
    const pixel = await kori.post(`/v1/merchants/${encodeURIComponent(param(req, "id"))}/pixels`, {
      json: { ad_account_id: text(req.body.ad_account_id), name: text(req.body.name) },
      idempotencyKey: idempotencyKeyOf(req),
    });
    return { to: `/merchants/${param(req, "id")}`, notice: `Pixel ${pixel.id} created${pixel.chosen ? " and chosen" : ""}. Its base code is in the API call below.` };
  }),
);

merchantRoutes.post(
  "/merchants/:id/pixels/selection",
  action(async (req) => {
    await kori.patch(`/v1/merchants/${encodeURIComponent(param(req, "id"))}/pixels/selection`, { pixel_ids: list(req.body.pixel_ids) });
    return { to: `/merchants/${param(req, "id")}`, notice: "Pixel choice saved." };
  }),
);

merchantRoutes.post(
  "/merchants/:id/disconnect",
  action(async (req) => {
    const id = param(req, "id");
    await kori.delete(`/v1/merchants/${encodeURIComponent(id)}`);
    const seller = store.sellerByMerchant(id);
    if (seller) store.linkMerchant(seller.id, null);
    return { to: "/merchants", notice: `Merchant ${id} disconnected.` };
  }),
);

/** Pages and Instagram accounts with their picture (`picture_url` needs no token: a browser may load it). */
function profiles(rows: any[]) {
  if (rows.length === 0) return html`<p class="muted">None.</p>`;
  return html`<ul class="profiles">${rows.map((row) => html`<li>${row.picture_url ? html`<img src="${row.picture_url}" alt="" width="40" height="40" loading="lazy">` : html`<span class="no-picture"></span>`}
  <span>${/^https:\/\//.test(row.link ?? "") ? html`<a href="${row.link}" rel="noreferrer">${row.name}</a>` : (row.name ?? row.username ?? "")} <code>${row.id}</code><br><span class="muted">${row.category ? `${row.category} · ` : ""}${number(row.followers_count)} followers</span></span></li>`)}</ul>`;
}

function simpleList(rows: any[]) {
  if (rows.length === 0) return html`<p class="muted">None.</p>`;
  return html`<ul>${rows.map((row) => html`<li>${row.name ?? row.username ?? row.phone_number ?? ""} <code>${row.id ?? `Page ${row.page_id}`}</code></li>`)}</ul>`;
}
