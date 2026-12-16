import { Router } from "express";
import { kori } from "../kori/client.js";
import { store } from "../store.js";
import { badge, date, html, money, number } from "../views/html.js";
import { action, idempotencyField, idempotencyKeyOf, optional, param, part, screen } from "./helpers.js";

export const campaignDetail = Router();
const BREAKDOWNS = ["age", "gender", "placement", "region", "weekday"];

/** One campaign: its state (re-read every few seconds while PUBLISHING), actions, history, statistics and diagnostic. */
campaignDetail.get(
  "/campaigns/:id",
  screen(async (req) => {
    const id = encodeURIComponent(param(req, "id"));
    const campaign = await kori.get(`/v1/campaigns/${id}`);
    const currency = campaign.currency;
    const period = { from: optional(req.query.from), to: optional(req.query.to) };
    const by = BREAKDOWNS.includes(String(req.query.by)) ? String(req.query.by) : "age";

    const insights = await part(
      () => kori.get(`/v1/campaigns/${id}/insights`, period),
      (stats) => html`<p class="muted">${stats.from} → ${stats.to} (ad account's days) · read from Facebook ${date(stats.collected_at)}</p>
<div class="figures">
  ${figure("Spent", money(stats.totals.spend, currency), money(stats.previous?.totals?.spend, currency))}
  ${figure("Impressions", number(stats.totals.impressions), number(stats.previous?.totals?.impressions))}
  ${figure("Link clicks", number(stats.totals.link_clicks), number(stats.previous?.totals?.link_clicks))}
  ${figure("Results", number(stats.totals.results), number(stats.previous?.totals?.results))}
  ${figure("Cost per result", money(stats.totals.cost_per_result, currency), money(stats.previous?.totals?.cost_per_result, currency))}
</div>
<table><thead><tr><th>Day</th><th>Spent</th><th>Impressions</th><th>Link clicks</th><th>Results</th></tr></thead><tbody>
${stats.days.map((day: any) => html`<tr><td>${day.date}</td><td>${money(day.spend, currency)}</td><td>${number(day.impressions)}</td><td>${number(day.link_clicks)}</td><td>${number(day.results)}</td></tr>`)}
</tbody></table>`,
    );
    const funnel = await part(() => kori.get(`/v1/campaigns/${id}/funnel`, period), (value) => funnelView(value));
    const breakdown = await part(
      () => kori.get(`/v1/campaigns/${id}/insights/breakdowns`, { ...period, by }),
      (split) => html`<table><thead><tr><th>${by}</th><th>Spent</th><th>Impressions</th><th>Results</th></tr></thead><tbody>
${split.data.map((row: any) => html`<tr><td>${row.value}</td><td>${money(row.totals.spend, currency)}</td><td>${number(row.totals.impressions)}</td><td>${number(row.totals.results)}</td></tr>`)}
</tbody></table>${split.data.length === 0 ? html`<p class="muted">Nothing yet.</p>` : ""}`,
    );
    const diagnostic = await part(
      () => kori.get(`/v1/campaigns/${id}/diagnostics/latest`, undefined, { "Accept-Language": "en" }),
      (diag) => html`<p>${badge(diag.verdict)} <b>${diag.score}/100</b> · ${diag.explanation.summary}</p>
<ul>${diag.explanation.findings.map((line: string) => html`<li>${line}</li>`)}</ul>
<p><b>What to do:</b></p><ul>${diag.explanation.recommendations.map((line: string) => html`<li>${line}</li>`)}</ul>
${diag.not_verified.length ? html`<p class="muted">Not checked: ${diag.not_verified.join(", ")}.</p>` : ""}
${diag.not_verified.includes("orders") ? html`<p class="muted">Report the shop's orders (<a href="/orders"><code>POST /v1/order-events</code></a>) and the audit checks them too.</p>` : ""}
${diag.fixes.map((fix: any) => fixView(fix, currency))}`,
    );
    const history = await part(
      () => kori.get(`/v1/campaigns/${id}/history`, { limit: 50 }),
      (page) => html`<ol class="history">${page.data.map((line: any) => html`<li>${date(line.occurred_at)} · <b>${line.kind}</b> ${historyValues(line, currency)}</li>`)}</ol>`,
    );
    const seller = store.sellerByMerchant(campaign.merchant_id);
    const live = ["ACTIVE", "PAUSED"].includes(campaign.state);
    return {
      title: campaign.name,
      active: "/campaigns",
      refreshSeconds: campaign.state === "PUBLISHING" || campaign.change_pending ? 4 : undefined,
      body: html`<h1>${campaign.name} ${badge(campaign.state)}</h1>
<p><code>${campaign.id}</code> · merchant <a href="/merchants/${campaign.merchant_id}"><code>${campaign.merchant_id}</code></a> · ${campaign.objective} → ${campaign.destination ?? "—"} · ${money(campaign.budget?.amount, currency)} ${campaign.budget?.kind === "DAILY" ? "/ day" : "in total"} · Page <code>${campaign.page_id ?? "—"}</code> · Facebook id <code>${campaign.meta_campaign_id ?? "—"}</code></p>
${campaign.state === "PUBLISHING" ? html`<p class="notice">Being created at Facebook… this page reloads every 4 seconds until it is ACTIVE or REJECTED (or wait for <code>campaign.published</code>).</p>` : ""}
${campaign.change_pending ? html`<p class="notice">A change is kept but Facebook does not have it yet (<code>change_pending</code>).</p>` : ""}
${campaign.rejection_reason ? html`<p class="problem">Rejected: <code>${campaign.rejection_reason}</code></p>` : ""}
${campaign.meta_refusal ? html`<div class="problem"><h3>${campaign.meta_refusal.title ?? "Facebook refused it"}</h3><p>${campaign.meta_refusal.message ?? "Facebook gave no explanation."}</p><p class="muted">Facebook's own words (<code>meta_refusal</code>), code ${campaign.meta_refusal.code ?? "—"} / ${campaign.meta_refusal.subcode ?? "—"}.</p></div>` : ""}
${campaign.policy_risks?.length ? html`<div class="warning"><b>Facebook may refuse this ad, or restrict the account:</b> ${campaign.policy_risks.map((risk: string) => html`<code>${risk}</code> `)}<br><span class="muted">A warning from Kori Ads (<code>policy_risks</code>): it never blocks the campaign. Change the text or the picture to lower the risk.</span></div>` : ""}
${campaign.suspension_reason ? html`<p class="problem">Suspended: <code>${campaign.suspension_reason}</code>${campaign.suspension_reason === "campaign.merchant_credits" ? html` — the seller has no campaign credit left: <a href="/merchants/${campaign.merchant_id}/credits">add some</a>.` : ""}</p>` : ""}
${campaign.change_failure ? html`<p class="problem">Facebook refused the last change: <code>${campaign.change_failure}</code></p>` : ""}
<section class="actions">
  ${campaign.state === "ACTIVE" ? button(campaign.id, "pause", "Pause") : ""}
  ${campaign.state === "PAUSED" ? button(campaign.id, "resume", "Resume") : ""}
  ${campaign.state === "SUSPENDED" ? button(campaign.id, "republish", "Republish") : ""}
  ${live || campaign.state === "SUSPENDED" ? button(campaign.id, "stop", "Stop for good", "danger") : ""}
  ${button(campaign.id, "duplicate", "Duplicate into a draft", "secondary")}
  ${button(campaign.id, "diagnostics", "Diagnose now", "secondary")}
  ${seller && campaign.destination === "WEBSITE" ? html`<a class="button secondary" href="/shop/${seller.id}?utm_source=kori_ads&utm_campaign=${campaign.id}${campaign.ads?.[0] ? `&utm_content=${campaign.ads[0].id}` : ""}">Visit the shop from this ad</a>` : ""}
</section>
${live && campaign.budget?.kind === "DAILY" && campaign.budget.amount != null ? html`<form method="post" action="/campaigns/${campaign.id}/budget" class="form inline">
  <label>New daily budget (${currency}) <input type="number" name="daily" min="0" step="any" value="${campaign.budget.amount / 100}"></label><button class="secondary">Change (once in 24 h)</button>
  ${campaign.budget_changeable_at ? html`<span class="muted">next change from ${date(campaign.budget_changeable_at)}</span>` : ""}
</form>` : ""}
<section class="card"><h2>Ads</h2><table><thead><tr><th>Ad</th><th>Media</th><th>Status</th><th></th></tr></thead><tbody>
${(campaign.ads ?? []).map((ad: any) => html`<tr><td><code>${ad.id}</code></td><td><code>${ad.media_id}</code></td><td>${badge(ad.status)}</td>
<td>${live ? html`<form method="post" action="/ads/${ad.id}/${ad.status === "PAUSED" ? "resume" : "pause"}?campaign=${campaign.id}"><button class="secondary">${ad.status === "PAUSED" ? "Resume" : "Pause"} this ad</button></form>` : ""}</td></tr>`)}
</tbody></table></section>
<section class="card"><h2>Statistics</h2>
<form method="get" class="filters"><label>From <input type="date" name="from" value="${period.from ?? ""}"></label><label>To <input type="date" name="to" value="${period.to ?? ""}"></label>
<label>Split by <select name="by">${BREAKDOWNS.map((value) => html`<option ${value === by ? "selected" : ""}>${value}</option>`)}</select></label><button class="secondary">Show</button></form>
${insights}<h3>From the ad to the delivered order</h3>${funnel}<h3>By ${by}</h3>${breakdown}</section>
<section class="grid2"><div class="card"><h2>Diagnostic</h2>${diagnostic}</div><div class="card"><h2>History</h2>${history}</div></section>`,
    };
  }),
);

for (const verb of ["pause", "resume", "stop", "republish"]) {
  campaignDetail.post(
    `/campaigns/:id/${verb}`,
    action(async (req) => {
      await kori.post(`/v1/campaigns/${encodeURIComponent(param(req, "id"))}/${verb}`);
      return { to: `/campaigns/${param(req, "id")}`, notice: `Done: ${verb}. Kept at once, sent to Facebook in the background.` };
    }),
  );
}

campaignDetail.post(
  "/campaigns/:id/duplicate",
  action(async (req) => {
    const draft = await kori.post(`/v1/campaigns/${encodeURIComponent(param(req, "id"))}/duplicate`, { idempotencyKey: idempotencyKeyOf(req) });
    return { to: `/drafts/${draft.id}`, notice: "A new draft with the campaign's content." };
  }),
);

campaignDetail.post(
  "/campaigns/:id/diagnostics",
  action(async (req) => {
    await kori.post(`/v1/campaigns/${encodeURIComponent(param(req, "id"))}/diagnostics`, { headers: { "Accept-Language": "en" } });
    return { to: `/campaigns/${param(req, "id")}`, notice: "Diagnosed again on the latest statistics." };
  }),
);

campaignDetail.post(
  "/campaigns/:id/budget",
  action(async (req) => {
    await kori.patch(`/v1/campaigns/${encodeURIComponent(param(req, "id"))}`, { budget: { daily: Math.round(Number(req.body.daily) * 100) } });
    return { to: `/campaigns/${param(req, "id")}`, notice: "Daily budget changed." };
  }),
);

for (const verb of ["pause", "resume"]) {
  campaignDetail.post(
    `/ads/:id/${verb}`,
    action(async (req) => {
      await kori.post(`/v1/ads/${encodeURIComponent(param(req, "id"))}/${verb}`);
      return { to: `/campaigns/${String(req.query.campaign ?? "")}`, notice: `Ad ${verb}d.` };
    }),
  );
}

function button(id: string, verb: string, label: string, kind = "") {
  return html`<form method="post" action="/campaigns/${id}/${verb}">${verb === "duplicate" ? idempotencyField() : ""}<button class="${kind}">${label}</button></form>`;
}

function figure(label: string, value: string, previous: string) {
  return html`<div class="figure"><span>${label}</span><b>${value}</b><small>before: ${previous}</small></div>`;
}

/** Facebook's side (the pixel counts visits to purchases), then ours: the orders reported with POST /v1/order-events. */
function funnelView(funnel: any) {
  const orders = funnel.orders;
  const steps: [string, number][] = [
    ["Impressions", funnel.impressions], ["Link clicks", funnel.link_clicks], ["Visits", funnel.landing_page_views],
    ["Adds to cart", funnel.adds_to_cart], ["Checkouts", funnel.checkouts_initiated], ["Purchases (pixel)", funnel.purchases],
  ];
  return html`<p class="muted">${funnel.from} → ${funnel.to}</p><div class="figures">${steps.map(([label, value]) => html`<div class="figure"><span>${label}</span><b>${number(value)}</b></div>`)}</div>
${funnel.orders_reported
    ? html`<p>Orders reported by the shop, by current status: ${badge("PLACED")} ${number(orders.placed)} · ${badge("CONFIRMED")} ${number(orders.confirmed)} · ${badge("DELIVERED")} ${number(orders.delivered)} (${money(orders.delivered_amount, funnel.currency)}) · ${badge("CANCELED")} ${number(orders.canceled)} · ${badge("RETURNED")} ${number(orders.returned)}</p>`
    : html`<p class="notice">No order reported for this campaign: what happens after the purchase is unknown. <a href="/orders">Report orders</a> (optional) to have it truly optimised.</p>`}`;
}

/** A fix the audit proposes and, three days after it was applied, what it changed. */
function fixView(fix: any, currency: string) {
  const perResult = (side: any) => (side.results > 0 ? money(Math.round(side.spend / side.results), currency) : "no result");
  return html`<p class="muted">Fix: <b>${fix.title}</b> ${fix.subject ? html`<code>${fix.subject}</code> ` : ""}(${fix.state}) — ${fix.why}
${fix.measured ? html`<br>Measured ${date(fix.measured.measured_at)}: ${perResult(fix.measured.before)} per result before, ${perResult(fix.measured.after)} since — ${fix.measured.better === null ? "no clear change" : fix.measured.better ? "better" : "worse"}.` : fix.measured_on ? html`<br>Its effect is measured on ${date(fix.measured_on)}.` : ""}</p>`;
}

/** The API gives the history's values; the site writes the sentence. */
function historyValues(line: any, currency: string) {
  const values = line.values ?? {};
  if (line.kind === "budget_changed") return `${money(values.from, currency)} → ${money(values.to, currency)}`;
  if (line.kind === "launched" && values.budget) return `${money(values.budget.amount, currency)} (${values.budget.kind})`;
  if (values.reason) return `(${values.reason})`;
  return "";
}
