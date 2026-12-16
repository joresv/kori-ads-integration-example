import { randomUUID } from "node:crypto";
import { Router } from "express";
import { kori } from "../kori/client.js";
import { store } from "../store.js";
import { badge, date, html, number } from "../views/html.js";
import { pager } from "../views/layout.js";
import { action, optional, param, part, screen, text } from "./helpers.js";
import { activeMerchants } from "./media.js";

export const creditRoutes = Router();

/**
 * OPTIONAL: a platform that sells campaigns to its sellers. With the policy `credits`, a seller publishes only with a
 * campaign credit (a monthly allowance, then the credits they bought). With `none` (the default) nothing is checked.
 * It never changes what Kori Ads bills the platform.
 */
creditRoutes.get(
  "/credits",
  screen(async () => {
    const policy = await part(() => kori.get("/v1/merchant-quota-policy"), (value) => policyForm("/credits/policy", value, "Save the default rule"));
    const merchants = await part(activeMerchants, (list) =>
      list.length === 0
        ? html`<p class="muted"><a href="/sellers">Connect a seller</a> first.</p>`
        : html`<ul>${list.map((merchant) => html`<li><a href="/merchants/${merchant.id}/credits">${store.seller(merchant.external_merchant_id)?.shopName ?? merchant.external_merchant_id}</a> <code>${merchant.id}</code></li>`)}</ul>`,
    );
    return {
      title: "Credits",
      active: "/credits",
      body: html`<h1>Sellers' campaign credits</h1>
<p class="lead"><b>Optional.</b> For a platform that sells campaigns to its sellers: each one publishes only while they have a credit. Leave the policy on <code>none</code> and nothing is checked.</p>
<section class="card"><h2>Default rule</h2><p class="problem">This rule covers <b>every application of your business</b>, LIVE ones included, for each seller without a rule of their own.</p>${policy}</section>
<section class="card"><h2>Each seller</h2>${merchants}</section>`,
    };
  }),
);

creditRoutes.post(
  "/credits/policy",
  action(async (req) => {
    await kori.put("/v1/merchant-quota-policy", policyBody(req.body));
    return { to: "/credits", notice: "Default rule saved: it applies to the next campaigns." };
  }),
);

/** One seller: the rule in force, what is left, and the ledger. */
creditRoutes.get(
  "/merchants/:id/credits",
  screen(async (req) => {
    const id = param(req, "id");
    const base = `/v1/merchants/${encodeURIComponent(id)}`;
    const params = { limit: "20", starting_after: optional(req.query.starting_after) };
    const quota = await part(
      () => kori.get(`${base}/campaign-quota`),
      (value) => html`<p>Rule <b>${value.policy}</b> (${value.own ? "their own" : "your default"}) · ${badge(value.credit_state)} · month from ${value.month_start}</p>
${value.credit_state !== "ok" ? html`<p class="problem">Credits ran out: add <b>${value.credits_to_add}</b> ${value.credit_state === "exhausted" ? html`before ${date(value.pause_deadline)}, or the running campaigns are paused.` : "to restart the paused campaigns."}</p>` : ""}
<div class="figures">
  ${figure("Available", value.available)}${figure("Left of the month's allowance", value.allowance_remaining)}${figure("Bought, left", value.purchased_remaining)}${figure("Used this month", value.used_this_month)}
</div>
<details><summary>A rule for this seller only</summary>${policyForm(`/merchants/${id}/credits/policy`, value, "Save this seller's rule")}
${value.own ? html`<form method="post" action="/merchants/${id}/credits/policy/delete"><button class="secondary">Go back to the default rule</button></form>` : ""}</details>`,
    );
    const ledger = await part(
      () => kori.get(`${base}/campaign-credits`, params),
      (page) => html`<table><thead><tr><th>When</th><th>What</th><th>Credits</th><th>Reference / campaign</th><th>Expires</th></tr></thead><tbody>
${page.data.map((line: any) => html`<tr><td>${date(line.created_at)}</td><td>${line.kind}${line.source ? ` (${line.source})` : ""}${line.reason ? html`<br><span class="muted">${line.reason}</span>` : ""}</td><td>${number(line.quantity)}</td>
<td>${line.campaign_id ? html`<a href="/campaigns/${line.campaign_id}"><code>${line.campaign_id}</code></a>` : html`<code>${line.reference ?? "—"}</code>`}</td><td>${date(line.expires_at)}</td></tr>`)}
</tbody></table>${page.data.length === 0 ? html`<p class="muted">Nothing yet.</p>` : ""}${pager(`/merchants/${id}/credits`, params, page)}`,
    );
    return {
      title: "Campaign credits",
      active: "/credits",
      body: html`<h1>Campaign credits of ${store.sellerByMerchant(id)?.shopName ?? html`<code>${id}</code>`}</h1>
<section class="card"><h2>Now</h2>${quota}</section>
<section class="card"><h2>The seller bought credits</h2>
<form method="post" action="/merchants/${id}/credits" class="form inline">
  <input type="hidden" name="reference" value="${`tikala-${randomUUID()}`}">
  <label>Credits (negative: take back) <input name="quantity" type="number" step="1" required value="5"></label>
  <label>Reason (needed to take back) <input name="reason" maxlength="200"></label>
  <label>Expire on <input name="expires_on" type="date"></label>
  <button>Add</button></form>
<p class="muted">Sent with our own <code>reference</code> (the sale): the same one twice adds the credits once.</p></section>
<section class="card"><h2>Ledger</h2>${ledger}</section>
<p><a href="/merchants/${id}">← Merchant</a></p>`,
    };
  }),
);

creditRoutes.post(
  "/merchants/:id/credits",
  action(async (req) => {
    const id = param(req, "id");
    const expiresOn = optional(req.body.expires_on);
    const line = await kori.post(`/v1/merchants/${encodeURIComponent(id)}/campaign-credits`, {
      json: {
        quantity: Number(req.body.quantity),
        reference: text(req.body.reference),
        ...(optional(req.body.reason) ? { reason: text(req.body.reason) } : {}),
        ...(expiresOn ? { expires_at: `${expiresOn}T23:59:59Z` } : {}),
      },
    });
    return { to: `/merchants/${id}/credits`, notice: `${line.kind}: ${line.quantity} credit(s).` };
  }),
);

creditRoutes.post(
  "/merchants/:id/credits/policy",
  action(async (req) => {
    const id = param(req, "id");
    await kori.put(`/v1/merchants/${encodeURIComponent(id)}/campaign-quota`, policyBody(req.body));
    return { to: `/merchants/${id}/credits`, notice: "This seller has their own rule now." };
  }),
);

creditRoutes.post(
  "/merchants/:id/credits/policy/delete",
  action(async (req) => {
    const id = param(req, "id");
    await kori.delete(`/v1/merchants/${encodeURIComponent(id)}/campaign-quota`);
    return { to: `/merchants/${id}/credits`, notice: "The default rule applies again. The credits stay." };
  }),
);

function policyForm(to: string, policy: any, label: string) {
  const choice = (name: string, values: string[]) => html`<select name="${name}">${values.map((value) => html`<option ${policy[name] === value ? "selected" : ""}>${value}</option>`)}</select>`;
  return html`<form method="post" action="${to}" class="form inline">
  <label>Policy ${choice("policy", ["none", "credits"])}</label>
  <label>Given each month <input name="monthly_allowance" type="number" min="0" step="1" required value="${policy.monthly_allowance}"></label>
  <label>A credit is used ${choice("consumption", ["per_active_month", "per_launch"])}</label>
  <label>Warn when left <input name="low_threshold" type="number" min="0" step="1" required value="${policy.low_threshold}"></label>
  <button class="secondary">${label}</button></form>`;
}

function policyBody(form: any) {
  return { policy: text(form.policy), monthly_allowance: Number(form.monthly_allowance), consumption: text(form.consumption), low_threshold: Number(form.low_threshold) };
}

function figure(label: string, value: number) {
  return html`<div class="figure"><span>${label}</span><b>${number(value)}</b></div>`;
}
