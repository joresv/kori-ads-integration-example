import express, { Router } from "express";
import { config } from "../config.js";
import { kori, KoriAdsClient } from "../kori/client.js";
import { WebhookSignature } from "../kori/webhook-signature.js";
import { store, type ReceivedEvent } from "../store.js";
import { badge, date, html, json } from "../views/html.js";
import { pager } from "../views/layout.js";
import { action, list, optional, param, part, screen, text } from "./helpers.js";

export const webhookRoutes = Router();
/** Only the receiver: mounted before the form parser, as it reads the raw body. */
export const webhookReceiver = Router();

const EVENTS = [
  "merchant.connected", "merchant.disconnected", "merchant.token_invalid", "merchant.token_expiring", "ad_account.health_changed", "pixel.created",
  "media.ready", "media.rejected", "campaign.published", "campaign.rejected", "campaign.completed", "campaign.account_disabled", "campaign.insights_updated",
  "diagnostic.ready", "diagnostic.checkpoint", "diagnostic.alert", "diagnostic.fix_measured", "order.status_changed",
  "merchant.campaign_quota_low", "merchant.campaign_quota_reached", "merchant.campaign_credits_exhausted", "merchant.campaign_credits_pause_soon",
  "merchant.campaigns_paused_for_credits", "merchant.campaigns_resumed",
  "billing.payment_due", "billing.suspended", "billing.reactivated", "billing.balance_low", "billing.campaign_counted", "wallet.credited",
];

/** The secrets that may sign a delivery: KORI_WEBHOOK_SECRET (an endpoint made elsewhere) and each endpoint this app created. */
function webhookSecrets(): string[] {
  return [config.kori.webhookSecret, ...Object.values(store.webhookSecrets())].filter(Boolean);
}

/** Refused deliveries: kept in memory only (the last 20), to show them without letting anyone fill our data. */
const refused: ReceivedEvent[] = [];

/**
 * The receiver: Kori Ads POSTs each event here. We need the RAW body to check the signature,
 * so this route reads it as bytes (express.raw), before any JSON parsing.
 * Answer 2xx fast (within 10 s) and do the work after; drop an event already handled (same `id`).
 */
webhookReceiver.post("/webhooks/kori-ads", express.raw({ type: "*/*", limit: "1mb" }), (req, res) => {
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const check = WebhookSignature.verify(raw, req.get("KoriAds-Signature"), webhookSecrets());
  if (!check.valid) {
    refused.unshift({
      id: req.get("KoriAds-Event-Id") ?? "unknown", type: req.get("KoriAds-Event-Type") ?? "unknown", receivedAt: new Date().toISOString(),
      deliveryId: req.get("KoriAds-Delivery-Id") ?? null, signatureValid: false, signatureProblem: check.reason, duplicate: false, body: null,
    });
    refused.splice(20);
    res.status(400).json({ error: "invalid signature" });
    return;
  }
  let event: any;
  try {
    event = JSON.parse(raw.toString("utf8"));
  } catch {
    res.status(400).json({ error: "not JSON" });
    return;
  }
  const duplicate = store.hasEvent(event.id);
  store.addEvent({
    id: event.id,
    type: event.type,
    receivedAt: new Date().toISOString(),
    deliveryId: req.get("KoriAds-Delivery-Id") ?? null,
    signatureValid: true,
    signatureProblem: null,
    duplicate,
    body: event,
  });
  res.status(200).json({ received: true });
  if (!duplicate) setImmediate(() => handle(event));
});

/** What our platform does with an event, after answering. Here: keep a seller's merchant id in step with Kori Ads. */
function handle(event: any): void {
  const data = event?.data ?? {};
  if (event.type === "merchant.connected" && data.external_merchant_id && store.seller(data.external_merchant_id)) {
    store.linkMerchant(data.external_merchant_id, data.merchant_id);
  }
  if (event.type === "merchant.disconnected") {
    const seller = store.sellerByMerchant(data.merchant_id);
    if (seller) store.linkMerchant(seller.id, null);
  }
}

webhookRoutes.get(
  "/webhooks",
  screen(async () => {
    const endpoints = await part(
      () => kori.get("/v1/webhook-endpoints"),
      (page) =>
        page.data.length === 0
          ? html`<p class="muted">No endpoint yet.</p>`
          : html`<table><thead><tr><th>Endpoint</th><th>Events</th><th>Status</th><th></th></tr></thead><tbody>
${page.data.map((endpoint: any) => html`<tr>
  <td><a href="/webhooks/${endpoint.id}"><code>${endpoint.id}</code></a><br>${endpoint.url}<br><span class="muted">${endpoint.description ?? ""}</span></td>
  <td>${endpoint.events.join(", ")}</td>
  <td>${badge(endpoint.status)}${endpoint.disabled_reason ? html`<br><code>${endpoint.disabled_reason}</code>` : ""}</td>
  <td class="row-actions">
    <form method="post" action="/webhooks/${endpoint.id}/test"><button class="secondary">Send a test event</button></form>
    <form method="post" action="/webhooks/${endpoint.id}/toggle"><input type="hidden" name="enabled" value="${endpoint.status === "ENABLED" ? "false" : "true"}"><button class="secondary">${endpoint.status === "ENABLED" ? "Disable" : "Enable"}</button></form>
    <form method="post" action="/webhooks/${endpoint.id}/delete" onsubmit="return confirm('Delete this endpoint?')"><button class="danger">Delete</button></form>
  </td></tr>`)}
</tbody></table>`,
    );
    const kept = Object.keys(store.webhookSecrets());
    const sources = [config.kori.webhookSecret ? "KORI_WEBHOOK_SECRET in .env" : "", kept.length ? `kept in data/db.json for ${kept.join(", ")}` : ""].filter(Boolean);
    const secretSource = sources.length ? sources.join(" · ") : null;
    return {
      title: "Webhooks",
      active: "/webhooks",
      body: html`<h1>Webhooks</h1>
<p class="lead">Kori Ads POSTs signed events to an https address of ours. This app receives them at <code>/webhooks/kori-ads</code>, checks <code>KoriAds-Signature</code>, answers 200 at once, then acts.</p>
<section class="grid2">
<div class="card"><h2>Our receiving address</h2>
${config.webhookUrl ? html`<p><code>${config.webhookUrl}</code></p>` : html`<p class="problem">Kori Ads can only reach a public https address. Start a tunnel to port ${config.port} (for example <code>npx cloudflared tunnel --url http://localhost:${config.port}</code>) and put its address in <code>PUBLIC_URL</code>, then restart.</p>`}
<p>Signature secret: ${secretSource ? html`${badge("READY")} ${secretSource}` : html`${badge("PENDING")} none yet — create the endpoint below, or set <code>KORI_WEBHOOK_SECRET</code>.`}</p>
</div>
<div class="card"><h2>Create an endpoint</h2>
<form method="post" action="/webhooks" class="form">
  <label>Address (https) <input name="url" type="url" required value="${config.webhookUrl ?? ""}" placeholder="https://…/webhooks/kori-ads"></label>
  <label><input type="checkbox" name="events" value="*" checked> All events (<code>*</code>, and those added later)</label>
  <details><summary>…or choose</summary>${EVENTS.map((event) => html`<label><input type="checkbox" name="events" value="${event}"> <code>${event}</code></label>`)}</details>
  <label>Description <input name="description" maxlength="200" value="Tikala example"></label>
  <button>Create</button>
</form>
<p class="muted">The answer holds the endpoint's secret (<code>whsec_…</code>), shown only once: this app keeps it in <code>data/</code> (never committed) to check signatures.</p></div>
</section>
<section class="card"><h2>Endpoints</h2>${endpoints}</section>
<section class="card"><h2>Events received here</h2>${receivedTable([...refused, ...store.events()].sort((a, b) => b.receivedAt.localeCompare(a.receivedAt)))}</section>`,
    };
  }),
);

webhookRoutes.get(
  "/webhooks/:id",
  screen(async (req) => {
    const id = encodeURIComponent(param(req, "id"));
    const params = { status: optional(req.query.status), limit: "20", starting_after: optional(req.query.starting_after) };
    const endpoint = await kori.get(`/v1/webhook-endpoints/${id}`);
    const deliveries = await part(
      () => kori.get(`/v1/webhook-endpoints/${id}/deliveries`, params),
      (page) => html`<table><thead><tr><th>Delivery</th><th>Event</th><th>Status</th><th>Last answer</th><th></th></tr></thead><tbody>
${page.data.map((delivery: any) => html`<tr>
  <td><code>${delivery.id}</code><br><span class="muted">${date(delivery.created_at)} · ${delivery.attempts} attempt(s)</span></td>
  <td><code>${delivery.event_type}</code><br><code>${delivery.event_id}</code></td>
  <td>${badge(delivery.status)}${delivery.next_attempt_at ? html`<br><span class="muted">next ${date(delivery.next_attempt_at)}</span>` : ""}</td>
  <td>${delivery.last_response_status ?? "—"} ${delivery.last_error ? html`<code>${delivery.last_error}</code>` : ""} <span class="muted">${delivery.last_duration_ms ?? ""} ms</span></td>
  <td><form method="post" action="/webhooks/${endpoint.id}/deliveries/${delivery.id}/redeliver"><button class="secondary">Send again</button></form></td></tr>`)}
</tbody></table>${pager(`/webhooks/${endpoint.id}`, params, page)}`,
    );
    return {
      title: endpoint.id,
      active: "/webhooks",
      body: html`<h1>Endpoint <code>${endpoint.id}</code> ${badge(endpoint.status)}</h1><p>${endpoint.url} · ${endpoint.events.join(", ")}</p>
<form method="post" action="/webhooks/${endpoint.id}/test"><button>Send a test event</button></form>
<h2>Deliveries (kept 30 days)</h2>${deliveries}<p><a href="/webhooks">← Webhooks</a></p>`,
    };
  }),
);

webhookRoutes.post(
  "/webhooks",
  action(async (req) => {
    const events = list(req.body.events);
    const endpoint = await kori.post("/v1/webhook-endpoints", {
      json: { url: text(req.body.url), events: events.includes("*") ? ["*"] : events, description: optional(req.body.description) },
      idempotencyKey: KoriAdsClient.newIdempotencyKey(),
    });
    store.keepWebhookSecret(endpoint.id, endpoint.secret); // shown only in this answer: keep it like a password
    return { to: "/webhooks", notice: `Endpoint ${endpoint.id} created; its secret is kept to check signatures.` };
  }),
);

webhookRoutes.post(
  "/webhooks/:id/test",
  action(async (req) => {
    const delivery = await kori.post(`/v1/webhook-endpoints/${encodeURIComponent(param(req, "id"))}/test`);
    return { to: `/webhooks/${param(req, "id")}`, notice: `Test delivery ${delivery.id} queued: it arrives within seconds (reload).` };
  }),
);

webhookRoutes.post(
  "/webhooks/:id/toggle",
  action(async (req) => {
    await kori.patch(`/v1/webhook-endpoints/${encodeURIComponent(param(req, "id"))}`, { enabled: req.body.enabled === "true" });
    return { to: "/webhooks" };
  }),
);

webhookRoutes.post(
  "/webhooks/:id/delete",
  action(async (req) => {
    await kori.delete(`/v1/webhook-endpoints/${encodeURIComponent(param(req, "id"))}`);
    store.forgetWebhookSecret(param(req, "id"));
    return { to: "/webhooks", notice: "Endpoint deleted." };
  }),
);

webhookRoutes.post(
  "/webhooks/:id/deliveries/:delivery/redeliver",
  action(async (req) => {
    await kori.post(`/v1/webhook-endpoints/${encodeURIComponent(param(req, "id"))}/deliveries/${encodeURIComponent(param(req, "delivery"))}/redeliver`);
    return { to: `/webhooks/${param(req, "id")}`, notice: "Sent again (same event id: a receiver drops it as a duplicate)." };
  }),
);

function receivedTable(events: ReceivedEvent[]) {
  if (events.length === 0) return html`<p class="muted">Nothing received yet.</p>`;
  return html`<table><thead><tr><th>Received</th><th>Event</th><th>Signature</th><th>Body</th></tr></thead><tbody>
${events.map((event) => html`<tr>
  <td>${date(event.receivedAt)}<br><code>${event.deliveryId ?? ""}</code></td>
  <td><code>${event.type}</code><br><code>${event.id}</code>${event.duplicate ? html` <span class="badge muted">duplicate, ignored</span>` : ""}</td>
  <td>${event.signatureValid ? html`<span class="badge ok">valid</span>` : html`<span class="badge bad">refused</span><br>${event.signatureProblem}`}</td>
  <td><details><summary>JSON</summary><pre>${json(event.body)}</pre></details></td></tr>`)}
</tbody></table>`;
}
