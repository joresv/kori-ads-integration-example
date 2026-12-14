import { Router } from "express";
import { kori } from "../kori/client.js";
import { date, html, money, number } from "../views/html.js";
import { pager } from "../views/layout.js";
import { optional, part, screen } from "./helpers.js";

export const developerRoutes = Router();

/** Our calls as Kori Ads logged them (30 days, secrets masked), the month's usage, and an error on purpose. */
developerRoutes.get(
  "/developers",
  screen(async (req) => {
    const params = { status: optional(req.query.status), method: optional(req.query.method), q: optional(req.query.q), limit: "20", starting_after: optional(req.query.starting_after) };
    const usage = await part(
      () => kori.get("/v1/usage", { month: optional(req.query.month) }),
      (month) => html`<div class="figures">
  <div class="figure"><span>Month</span><b>${month.month}</b></div>
  <div class="figure"><span>Calls</span><b>${number(month.calls)}</b><small>${number(month.errors)} errors</small></div>
  <div class="figure"><span>Active merchants</span><b>${number(month.active_merchants)}</b></div>
  <div class="figure"><span>Campaigns published</span><b>${number(month.campaigns_published)}</b></div>
  <div class="figure"><span>Spent</span><b>${month.spend.length ? month.spend.map((row: any) => money(row.amount, row.currency)).join(" · ") : "—"}</b></div>
</div>`,
    );
    const logs = await part(
      () => kori.get("/v1/request-logs", params),
      (page) => html`<table><thead><tr><th>When</th><th>Call</th><th>Status</th><th>Error code</th><th>Request id</th></tr></thead><tbody>
${page.data.map((call: any) => html`<tr><td>${date(call.created_at)}</td><td><code>${call.method} ${call.path}</code></td>
<td><span class="status s${String(call.status)[0]}">${call.status}</span> <span class="muted">${call.duration_ms} ms</span></td><td>${call.error_code ? html`<code>${call.error_code}</code>` : ""}</td><td><code>${call.request_id}</code></td></tr>`)}
</tbody></table>${pager("/developers", params, page)}`,
    );
    return {
      title: "Logs & usage",
      active: "/developers",
      body: html`<h1>Logs &amp; usage</h1>
<section class="card"><h2>This month (<code>GET /v1/usage</code>)</h2>${usage}</section>
<section class="card"><h2>Errors, on purpose</h2>
<p>Every error is an RFC 9457 problem (<code>application/problem+json</code>) with a stable <code>code</code> to branch on, a <code>detail</code> for people and a <code>request_id</code> for support.</p>
<p><a class="button secondary" href="/developers/error?kind=not_found">A merchant that does not exist (404)</a>
<a class="button secondary" href="/developers/error?kind=invalid">A list with a bad limit (400)</a></p></section>
<section class="card"><h2>Our calls (<code>GET /v1/request-logs</code>, 30 days)</h2>
<form method="get" class="filters">
  <label>Show <select name="status"><option value="">all</option><option value="errors" ${params.status === "errors" ? "selected" : ""}>errors only</option></select></label>
  <label>Method <select name="method"><option value="">any</option>${["GET", "POST", "PUT", "PATCH", "DELETE"].map((method) => html`<option ${params.method === method ? "selected" : ""}>${method}</option>`)}</select></label>
  <label>Request id or path <input name="q" value="${params.q ?? ""}"></label><button class="secondary">Filter</button>
</form>${logs}</section>`,
    };
  }),
);

developerRoutes.get(
  "/developers/error",
  screen(async (req) => {
    const shown = await part(
      () => (req.query.kind === "invalid" ? kori.get("/v1/merchants", { limit: 1000 }) : kori.get("/v1/merchants/mer_00000000000000000000000000000000")),
      () => html`<p>No error this time.</p>`,
    );
    return { title: "An error", active: "/developers", body: html`<h1>What an error looks like</h1>${shown}<p><a href="/developers">← Logs &amp; usage</a></p>` };
  }),
);
