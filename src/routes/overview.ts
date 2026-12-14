import { Router } from "express";
import { config } from "../config.js";
import { kori } from "../kori/client.js";
import { store } from "../store.js";
import { badge, html } from "../views/html.js";
import { part, screen } from "./helpers.js";

export const overviewRoutes = Router();

/** Where the integration stands: the key, the application behind it, the service status, and the next steps. */
overviewRoutes.get(
  "/",
  screen(async () => {
    const application = config.hasKey
      ? await part(
          () => kori.get("/v1/application"),
          (app) => html`<table class="kv">
  <tr><th>Application</th><td><code>${app.id}</code></td></tr>
  <tr><th>Environment</th><td>${badge(app.environment)} ${app.environment === "SANDBOX" ? "simulated Facebook: no money is spent, results are made up" : "real Facebook ads, real money"}</td></tr>
  <tr><th>Rights of the token</th><td>${app.scopes.map((scope: string) => html`<code>${scope}</code> `)}</td></tr>
</table>`,
        )
      : html`<div class="problem"><h3>No key yet</h3><p>Copy <code>.env.example</code> to <code>.env</code>, put your <code>KORI_CLIENT_ID</code> and <code>KORI_CLIENT_SECRET</code>, then restart.</p></div>`;
    const status = await part(
      () => kori.getPublic("/v1/status"),
      (status) => html`<p>Overall ${badge(status.status)}</p><p>${status.components.map((component: any) => html`<span class="muted">${component.id}</span> ${badge(component.status)} · `)}</p>`,
    );
    const connected = store.sellers().filter((seller) => seller.merchantId).length;
    return {
      title: "Overview",
      active: "/",
      body: html`<h1>Tikala × Kori Ads</h1>
<p class="lead">Tikala is a <em>fictional</em> shop platform. Its sellers advertise on Facebook and Instagram through Kori Ads:
this app is Tikala's server. Every screen lists, at the bottom, the Kori Ads calls it made.</p>
<section class="grid2">
  <div class="card"><h2>Your Kori Ads application</h2>${application}</div>
  <div class="card"><h2>Kori Ads status</h2>${status}<p class="muted">From <code>GET /v1/status</code> (no token needed).</p></div>
</section>
<section class="card">
  <h2>Try the whole journey</h2>
  <ol class="steps">
    <li class="${config.hasKey ? "done" : ""}">Create a <b>SANDBOX</b> application and a key in the Kori Ads console (Developers), with the return address <code>${config.connectReturnUrl}</code>. Put the key in <code>.env</code>.</li>
    <li class="${connected ? "done" : ""}"><a href="/sellers">Connect a seller</a> to Facebook through a Connect session (${connected} of ${store.sellers().length} connected).</li>
    <li><a href="/merchants">Read the merchant</a>: ad accounts, Pages, pixels; change the defaults.</li>
    <li><a href="/media">Send a media</a> (from a file, from an address, or a large-file upload) and wait until it is <code>READY</code>.</li>
    <li><a href="/campaigns/new">Create a campaign draft</a>, estimate its audience, publish it.</li>
    <li>Follow the <a href="/campaigns">campaign</a>: statistics, breakdowns, diagnostic, pause, budget.</li>
    <li class="${config.webhookUrl ? "done" : ""}"><a href="/webhooks">Receive webhooks</a>: needs a public https address (a tunnel) in <code>PUBLIC_URL</code>.</li>
    <li>See <a href="/developers">your calls and usage</a>, and what an error looks like.</li>
  </ol>
  <p class="muted">Going LIVE: create a LIVE application with its own key and return address, and change only <code>KORI_CLIENT_ID</code> / <code>KORI_CLIENT_SECRET</code>. The code does not change.</p>
</section>`,
    };
  }),
);
