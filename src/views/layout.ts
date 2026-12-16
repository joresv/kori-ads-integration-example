import { config } from "../config.js";
import type { RecordedCall } from "../kori/call-recorder.js";
import { KoriProblem, MissingKeyError } from "../kori/client.js";
import { html, json, type SafeHtml } from "./html.js";

const NAV = [
  ["/", "Overview"],
  ["/sellers", "Sellers"],
  ["/merchants", "Merchants"],
  ["/media", "Media"],
  ["/campaigns", "Campaigns"],
  ["/orders", "Orders"],
  ["/credits", "Credits"],
  ["/webhooks", "Webhooks"],
  ["/developers", "Logs & usage"],
] as const;

export interface PageOptions {
  title: string;
  active?: string;
  body: SafeHtml;
  calls: RecordedCall[];
  /** Reload the page every few seconds (a campaign being published, a media being processed). */
  refreshSeconds?: number;
  notice?: string | null;
}

/** The page frame: header, navigation, the content, and the "API calls" panel of what this page asked Kori Ads. */
export function page(options: PageOptions): string {
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${options.refreshSeconds ? html`<meta http-equiv="refresh" content="${options.refreshSeconds}">` : ""}
<title>${options.title} · Tikala × Kori Ads</title>
<link rel="stylesheet" href="/style.css">
</head>
<body>
<header class="top">
  <a class="brand" href="/"><strong>Tikala</strong> <span>shop platform · Kori Ads integration example</span></a>
  <nav>${NAV.map(([href, label]) => html`<a href="${href}" class="${options.active === href ? "active" : ""}">${label}</a>`)}</nav>
</header>
<main>
  ${options.notice ? html`<p class="notice">${options.notice}</p>` : ""}
  ${options.body}
</main>
${callsPanel(options.calls)}
<footer>Example code — Kori Ads API at <code>${config.kori.apiUrl}</code>. Every Kori Ads call is made by this server, never by the browser.</footer>
</body>
</html>`.value;
}

/** The learner's panel: every Kori Ads call made to build this page, with its answer. */
export function callsPanel(calls: RecordedCall[]): SafeHtml {
  return html`<aside class="calls">
  <h2>API calls made for this page <small>(${calls.length})</small></h2>
  ${calls.length === 0 ? html`<p class="muted">No call to Kori Ads for this page.</p>` : ""}
  ${calls.map(
    (call) => html`<details>
    <summary><span class="method ${call.method}">${call.method}</span> <code>${call.path}</code>
      <span class="status s${String(call.status)[0]}">${call.status || "network error"}</span>
      <span class="muted">${call.durationMs} ms</span>
      ${call.replayed ? html`<span class="badge info">Idempotent-Replayed</span>` : ""}</summary>
    <dl>
      <dt>X-Request-Id</dt><dd><code>${call.requestId ?? "—"}</code></dd>
      ${call.idempotencyKey ? html`<dt>Idempotency-Key</dt><dd><code>${call.idempotencyKey}</code></dd>` : ""}
      <dt>Authorization</dt><dd><code>${call.path.startsWith("/v1/oauth/token") ? "Basic (client_id:client_secret) — hidden" : "Bearer <access token> — hidden"}</code></dd>
    </dl>
    ${call.requestBody !== undefined ? html`<h4>Request body</h4><pre>${typeof call.requestBody === "string" ? call.requestBody : json(call.requestBody)}</pre>` : ""}
    <h4>Response body</h4><pre>${call.responseBody === null ? "(empty)" : typeof call.responseBody === "string" ? call.responseBody : json(call.responseBody)}</pre>
  </details>`,
  )}
</aside>`;
}

/** An error, shown as the API sent it: an RFC 9457 problem with its stable `code` and the request id for support. */
export function problemBox(error: unknown): SafeHtml {
  if (error instanceof MissingKeyError) {
    return html`<div class="problem"><h3>No Kori Ads key yet</h3><p>${error.message}</p><p>See <a href="/">the overview</a> for the steps.</p></div>`;
  }
  if (error instanceof KoriProblem) {
    return html`<div class="problem">
  <h3>${error.status} · <code>${error.code}</code></h3>
  <p>${error.detail || error.title}</p>
  <p class="muted">Request id: <code>${error.requestId ?? "—"}</code>${error.retryAfter ? html` · Retry-After: ${error.retryAfter}s` : ""} — branch on <code>code</code>, show <code>detail</code> to people, quote the request id to support.</p>
  <details><summary>The problem as received (application/problem+json)</summary><pre>${json(error.body)}</pre></details>
</div>`;
  }
  return html`<div class="problem"><h3>Unexpected error</h3><p>${error instanceof Error ? error.message : String(error)}</p></div>`;
}

/** "Next page" link of a cursor-paginated list: `starting_after` = the last id received, while `has_more` is true. */
export function pager(basePath: string, params: Record<string, string | undefined>, list: { data: { id: string }[]; has_more: boolean }): SafeHtml {
  const first = new URLSearchParams(Object.entries(params).filter(([key, value]) => value && key !== "starting_after") as [string, string][]);
  const next = new URLSearchParams(first);
  const last = list.data.at(-1);
  if (last) next.set("starting_after", last.id);
  return html`<p class="pager">
  ${params.starting_after ? html`<a href="${basePath}?${first.toString()}">← First page</a>` : ""}
  ${list.has_more && last ? html`<a href="${basePath}?${next.toString()}">Next page →</a>` : html`<span class="muted">No more pages (<code>has_more: false</code>)</span>`}
</p>`;
}
