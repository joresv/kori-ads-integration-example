import { Router } from "express";
import { kori } from "../kori/client.js";
import { badge, date, html, json, money } from "../views/html.js";
import { pager } from "../views/layout.js";
import { draftBody, draftForm, type FormContext } from "./campaign-form.js";
import { campaignDetail } from "./campaign-detail.js";
import { action, idempotencyField, idempotencyKeyOf, optional, param, part, screen, text } from "./helpers.js";
import { activeMerchants, merchantSelect } from "./media.js";

export const campaignRoutes = Router();
const TABS = ["all", "live", "paused", "ended", "problem"] as const;

/** Campaigns by tab (with the count of every tab), searched by name, paginated; and the drafts in progress. */
campaignRoutes.get(
  "/campaigns",
  screen(async (req) => {
    const params = { status: optional(req.query.status) ?? "all", q: optional(req.query.q), merchant_id: optional(req.query.merchant_id), limit: "10", starting_after: optional(req.query.starting_after) };
    const campaigns = await part(
      () => kori.get("/v1/campaigns", params),
      (page) => html`<nav class="tabs">${TABS.map((tab) => html`<a class="${params.status === tab ? "active" : ""}" href="/campaigns?status=${tab}${params.q ? `&q=${encodeURIComponent(params.q)}` : ""}">${tab} <small>${page.counts?.[tab] ?? 0}</small></a>`)}</nav>
<table><thead><tr><th>Campaign</th><th>Merchant</th><th>State</th><th>Goal</th><th>Budget</th><th>Created</th></tr></thead><tbody>
${page.data.map((campaign: any) => html`<tr>
  <td><a href="/campaigns/${campaign.id}">${campaign.name}</a><br><code>${campaign.id}</code></td>
  <td><code>${campaign.merchant_id}</code></td>
  <td>${badge(campaign.state)}${campaign.change_pending ? html` <span class="badge info">change pending</span>` : ""}</td>
  <td>${campaign.objective} → ${campaign.destination ?? "—"}</td>
  <td>${money(campaign.budget?.amount, campaign.currency)} ${campaign.budget?.kind === "DAILY" ? "/ day" : "total"}</td>
  <td>${date(campaign.created_at)}</td></tr>`)}
</tbody></table>${page.data.length === 0 ? html`<p class="muted">No campaign in this tab.</p>` : ""}${pager("/campaigns", params, page)}`,
    );
    const drafts = await part(
      () => kori.get("/v1/campaigns/drafts", { limit: 20 }),
      (page) =>
        page.data.length === 0
          ? html`<p class="muted">No draft.</p>`
          : html`<ul>${page.data.map((draft: any) => html`<li><a href="/drafts/${draft.id}">${draft.name || "(no name yet)"}</a> <code>${draft.id}</code> · ${draft.product_name ?? ""} · updated ${date(draft.updated_at)}</li>`)}</ul>`,
    );
    return {
      title: "Campaigns",
      active: "/campaigns",
      body: html`<h1>Campaigns</h1>
<p><a class="button" href="/campaigns/new">New campaign</a></p>
<form method="get" class="filters"><input type="hidden" name="status" value="${params.status}">
  <label>Name contains <input name="q" value="${params.q ?? ""}"></label><button class="secondary">Search</button></form>
${campaigns}
<section class="card"><h2>Drafts</h2>${drafts}</section>`,
    };
  }),
);

/** The form's data: the ad account's setup (currency, goals, buttons, budget scale, limits), Pages, pixels, READY media, countries. */
async function formContext(merchantId: string, adAccountId: string): Promise<FormContext> {
  const merchant = encodeURIComponent(merchantId);
  const [setup, pages, pixels, media, countries] = await Promise.all([
    kori.get("/v1/campaigns/setup", { merchant_id: merchantId, ad_account_id: adAccountId }),
    kori.get(`/v1/merchants/${merchant}/pages`),
    kori.get(`/v1/merchants/${merchant}/pixels`),
    kori.get("/v1/media", { merchant_id: merchantId, status: "READY", limit: 100 }),
    kori.getPublic("/v1/reference/countries"),
  ]);
  return {
    merchantId,
    adAccountId,
    setup,
    pages: pages.data,
    pixels: pixels.data.filter((pixel: any) => pixel.ad_account_id === adAccountId),
    media: media.data.filter((item: any) => item.ad_account_id === adAccountId),
    countries: countries.data,
  };
}

/** Step 1: which seller and ad account. Step 2: the draft form, built from the account's setup. */
campaignRoutes.get(
  "/campaigns/new",
  screen(async (req) => {
    const merchantId = optional(req.query.merchant_id);
    if (!merchantId) {
      const chooser = await part(activeMerchants, (merchants) =>
        merchants.length === 0
          ? html`<p class="muted"><a href="/sellers">Connect a seller</a> first.</p>`
          : html`<form method="get" class="form inline"><label>Seller ${merchantSelect(merchants)}</label><button>Next</button></form>`,
      );
      return { title: "New campaign", active: "/campaigns", body: html`<h1>New campaign</h1>${chooser}` };
    }
    const accounts = (await kori.get(`/v1/merchants/${encodeURIComponent(merchantId)}/ad-accounts`)).data as any[];
    const merchant = await kori.get(`/v1/merchants/${encodeURIComponent(merchantId)}`);
    const adAccountId = optional(req.query.ad_account_id) ?? merchant.default_ad_account_id ?? accounts.find((account) => account.active)?.id;
    const form = await part(() => formContext(merchantId, adAccountId), (context) => html`
<p>Currency <b>${context.setup.currency}</b> · ${context.setup.can_run_ads ? "the account can run ads" : html`<span class="badge bad">the account cannot run ads now</span>`} · names get the prefix <code>${context.setup.name_prefix}</code> at Facebook.</p>
${draftForm(context, null, "/campaigns/drafts")}`);
    return {
      title: "New campaign",
      active: "/campaigns",
      body: html`<h1>New campaign for <code>${merchant.external_merchant_id}</code></h1>
<form method="get" class="filters"><input type="hidden" name="merchant_id" value="${merchantId}">
  <label>Ad account <select name="ad_account_id" onchange="this.form.submit()">${accounts.map((account) => html`<option value="${account.id}" ${account.id === adAccountId ? "selected" : ""} ${account.active ? "" : "disabled"}>${account.name} · ${account.currency}${account.active ? "" : ` (${account.health})`}</option>`)}</select></label>
</form>
${form}`,
    };
  }),
);

/** Creating a draft takes an Idempotency-Key: a retry after a network cut gives back the same draft, not a second one. */
campaignRoutes.post(
  "/campaigns/drafts",
  action(async (req) => {
    const draft = await kori.post("/v1/campaigns/drafts", {
      json: { merchant_id: text(req.body.merchant_id), ad_account_id: text(req.body.ad_account_id), ...draftBody(req.body) },
      idempotencyKey: idempotencyKeyOf(req),
    });
    return { to: `/drafts/${draft.id}`, notice: "Draft created." };
  }),
);

campaignRoutes.get(
  "/drafts/:id",
  screen(async (req) => {
    const id = encodeURIComponent(param(req, "id"));
    const draft = await kori.get(`/v1/campaigns/drafts/${id}`);
    const estimate = await part(
      () => kori.get(`/v1/campaigns/drafts/${id}/audience-estimate`),
      (value) => html`<p><b>${value.low.toLocaleString("en")} – ${value.high.toLocaleString("en")}</b> people. <meter min="0" max="1" low="0.25" high="0.9" optimum="0.6" value="${value.position}"></meter> ${value.position < 0.25 ? "narrow" : value.position > 0.9 ? "very broad" : "fine"}</p>`,
    );
    const edit = await part(() => formContext(draft.merchant_id, draft.ad_account_id), (context) => draftForm(context, draft, `/drafts/${draft.id}`));
    const processing = (draft.media ?? []).some((media: any) => media.status === "PROCESSING");
    return {
      title: draft.name || draft.id,
      active: "/campaigns",
      refreshSeconds: processing ? 5 : undefined,
      body: html`<h1>Draft <code>${draft.id}</code></h1>
<p>${draft.name || "(no name yet)"} · ${draft.objective ?? "?"} → ${draft.destination ?? "—"} · ${money(draft.budget?.amount, draft.currency)} / day · media ${(draft.media ?? []).map((media: any) => html`${badge(media.status)} `)}</p>
<section class="grid2">
  <div class="card"><h2>Audience estimate</h2>${estimate}<p class="muted"><code>GET …/audience-estimate</code>: asks Facebook about the targeting as saved.</p></div>
  <div class="card"><h2>Publish</h2>
    <form method="post" action="/drafts/${draft.id}/publish">${idempotencyField()}<button>Publish the campaign</button></form>
    <p class="muted">Checks the draft, then the campaign is created at Facebook in the background (<code>PUBLISHING</code>). With an Idempotency-Key.</p>
    <form method="post" action="/drafts/${draft.id}/delete" onsubmit="return confirm('Delete this draft?')"><button class="danger">Delete the draft</button></form>
  </div>
</section>
<details class="card"><summary>Edit the draft (<code>PUT</code> replaces it whole)</summary>${edit}</details>
<details><summary>The draft as the API returns it</summary><pre>${json(draft)}</pre></details>`,
    };
  }),
);

campaignRoutes.post(
  "/drafts/:id",
  action(async (req) => {
    await kori.put(`/v1/campaigns/drafts/${encodeURIComponent(param(req, "id"))}`, draftBody(req.body));
    return { to: `/drafts/${param(req, "id")}`, notice: "Draft saved." };
  }),
);

campaignRoutes.post(
  "/drafts/:id/publish",
  action(async (req) => {
    const campaign = await kori.post(`/v1/campaigns/drafts/${encodeURIComponent(param(req, "id"))}/publish`, { idempotencyKey: idempotencyKeyOf(req) });
    return { to: `/campaigns/${campaign.id}`, notice: "Published: Kori Ads is creating the campaign at Facebook." };
  }),
);

campaignRoutes.post(
  "/drafts/:id/delete",
  action(async (req) => {
    await kori.delete(`/v1/campaigns/drafts/${encodeURIComponent(param(req, "id"))}`);
    return { to: "/campaigns", notice: "Draft deleted." };
  }),
);

campaignRoutes.use(campaignDetail);
