import { Router } from "express";
import multer from "multer";
import { kori, KoriProblem } from "../kori/client.js";
import { badge, date, html, number } from "../views/html.js";
import { pager } from "../views/layout.js";
import { action, optional, part, screen, text, withFlash } from "./helpers.js";

export const mediaRoutes = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

/** The active merchants, for the forms' "which seller" choice. */
export async function activeMerchants(): Promise<any[]> {
  const page = await kori.get("/v1/merchants", { status: "ACTIVE", limit: 100 });
  return page.data;
}

export function merchantSelect(merchants: any[], selected?: string) {
  return html`<select name="merchant_id" required>${merchants.map(
    (merchant) => html`<option value="${merchant.id}" ${merchant.id === selected ? "selected" : ""}>${merchant.external_merchant_id} · ${merchant.id}</option>`,
  )}</select>`;
}

/** The ad account chosen in a form, or the merchant's default one. */
async function adAccountOf(merchantId: string, adAccountId: string | undefined): Promise<string> {
  if (adAccountId) return adAccountId;
  const merchant = await kori.get(`/v1/merchants/${encodeURIComponent(merchantId)}`);
  return merchant.default_ad_account_id;
}

mediaRoutes.get(
  "/media",
  screen(async (req) => {
    const params = { status: optional(req.query.status), merchant_id: optional(req.query.merchant_id), limit: optional(req.query.limit) ?? "10", starting_after: optional(req.query.starting_after) };
    let processing = false;
    const table = await part(
      () => kori.get("/v1/media", params),
      (page) => {
        processing = page.data.some((media: any) => media.status === "PROCESSING");
        return html`<table><thead><tr><th></th><th>Media</th><th>Merchant / ad account</th><th>Kind</th><th>Size</th><th>Status</th><th>Sent</th></tr></thead><tbody>
${page.data.map((media: any) => html`<tr>
  <td>${media.kind === "IMAGE" ? html`<img class="thumb" src="/media/${media.id}/file" alt="" loading="lazy">` : html`<a href="/media/${media.id}/file">Watch</a>`}</td>
  <td>${media.name}<br><code>${media.id}</code></td>
  <td><code>${media.merchant_id}</code><br><code>${media.ad_account_id}</code></td>
  <td>${media.kind} · ${media.format}<br><span class="muted">${media.width}×${media.height}${media.duration_ms ? ` · ${Math.round(media.duration_ms / 1000)} s` : ""}</span></td>
  <td>${number(Math.round(media.size_bytes / 1024))} kB</td>
  <td>${badge(media.status)}${media.rejection_reason ? html`<br><code>${media.rejection_reason}</code>` : ""}
    <details><summary>Use on another ad account</summary><form method="post" action="/media/${media.id}/copy"><input name="ad_account_id" required placeholder="act_…" aria-label="Ad account id"><button class="secondary">Copy</button></form></details></td>
  <td>${date(media.created_at)}</td></tr>`)}
</tbody></table>${page.data.length === 0 ? html`<p class="muted">No media yet.</p>` : ""}${pager("/media", params, page)}`;
      },
    );
    const merchants = await part(activeMerchants, (list) =>
      list.length === 0
        ? html`<p class="muted">Connect a seller first.</p>`
        : html`<form method="post" action="/media" enctype="multipart/form-data" class="form">
  <label>Seller ${merchantSelect(list, params.merchant_id)}</label>
  <label>Ad account id <input name="ad_account_id" placeholder="empty: the merchant's default"></label>
  <label>Name <input name="name" maxlength="100" placeholder="Red dress, front"></label>
  <fieldset><legend>How to send it</legend>
    <label><input type="radio" name="how" value="file" checked> <code>POST /v1/media</code> — the file in the request (small files)</label>
    <label><input type="radio" name="how" value="upload"> <code>POST /v1/media/uploads</code> → <code>PUT</code> the file → <code>…/complete</code> (large files)</label>
    <label><input type="radio" name="how" value="url"> <code>POST /v1/media/from-url</code> — Kori Ads fetches a public address</label>
  </fieldset>
  <label>File (JPEG, PNG ≥ 600 px wide; MP4, MOV) <input type="file" name="file" accept="image/jpeg,image/png,video/mp4,video/quicktime"></label>
  <label>…or a public address <input name="url" type="url" placeholder="https://…/product.jpg"></label>
  <button>Send</button>
</form>`,
    );
    return {
      title: "Media",
      active: "/media",
      refreshSeconds: processing ? 5 : undefined,
      body: html`<h1>Media</h1>
<p class="lead">An ad needs at least one image or video, sent for the seller's ad account. It is <code>PROCESSING</code> until Facebook has it, then <code>READY</code> (<code>media.ready</code>) or <code>REJECTED</code>. The same file sent twice gives the same media.${processing ? " This page reloads every 5 seconds while a media is processing." : ""}</p>
<section class="card"><h2>Send a media</h2>${merchants}</section>
<form method="get" class="filters">
  <label>Status <select name="status">${["", "PROCESSING", "READY", "REJECTED"].map((value) => html`<option value="${value}" ${params.status === value ? "selected" : ""}>${value || "all"}</option>`)}</select></label>
  <label>Merchant id <input name="merchant_id" value="${params.merchant_id ?? ""}" placeholder="mer_…"></label>
  <button class="secondary">Filter</button>
</form>
${table}`,
    };
  }),
);

/**
 * The image or video itself. GET /v1/media/{id}/file needs the token, so the browser asks our server, which asks Kori Ads:
 * the token never reaches the browser. Only the types the API gives are passed on.
 */
mediaRoutes.get("/media/:id/file", async (req, res) => {
  try {
    const file = await kori.download(`/v1/media/${encodeURIComponent(String(req.params.id))}/file`);
    if (!["image/jpeg", "image/png", "video/mp4", "video/quicktime"].includes(file.type)) throw new Error(`Unexpected type ${file.type}`);
    res.set({ "Content-Type": file.type, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=3600" }).send(file.bytes);
  } catch (error) {
    res.status(error instanceof KoriProblem ? error.status : 502).end();
  }
});

/** Facebook keeps media per ad account: a copy makes it usable on another account of the same merchant, without sending it again. */
mediaRoutes.post(
  "/media/:id/copy",
  action(async (req) => {
    const copy = await kori.post(`/v1/media/${encodeURIComponent(String(req.params.id))}/copy`, { json: { ad_account_id: text(req.body.ad_account_id) } });
    return { to: `/media?merchant_id=${copy.merchant_id}`, notice: `Copy ${copy.id} on ${copy.ad_account_id} is ${copy.status}.` };
  }),
);

mediaRoutes.post(
  "/media",
  (req, res, next) => upload.single("file")(req, res, (error?: unknown) => {
    if (error) res.redirect(303, withFlash("/media", "The file could not be read (50 MB at most)."));
    else next();
  }),
  action(async (req) => {
    const merchantId = text(req.body.merchant_id);
    const adAccountId = await adAccountOf(merchantId, optional(req.body.ad_account_id));
    const name = optional(req.body.name);
    const file = req.file;
    let media: any;
    if (req.body.how === "url") {
      media = await kori.post("/v1/media/from-url", { json: { merchant_id: merchantId, ad_account_id: adAccountId, name, url: text(req.body.url) } });
    } else if (!file) {
      throw new Error("Choose a file (or pick “from an address”).");
    } else if (req.body.how === "upload") {
      media = await sendInThreeSteps(merchantId, adAccountId, name, file);
    } else {
      const form = new FormData();
      form.set("merchant_id", merchantId);
      form.set("ad_account_id", adAccountId);
      if (name) form.set("name", name);
      form.set("file", new Blob([new Uint8Array(file.buffer)], { type: file.mimetype }), file.originalname);
      media = await kori.post("/v1/media", { form });
    }
    return { to: `/media?merchant_id=${merchantId}`, notice: `Media ${media.id} is ${media.status}.` };
  }),
);

/** For large files (or from a browser): open an upload, PUT the file to the address given, then complete it. */
async function sendInThreeSteps(merchantId: string, adAccountId: string, name: string | undefined, file: Express.Multer.File) {
  const opened = await kori.post("/v1/media/uploads", {
    json: { merchant_id: merchantId, ad_account_id: adAccountId, name, content_type: file.mimetype, size_bytes: file.size },
  });
  // The PUT goes to the storage address, not to the API: no token, exactly the headers given.
  const put = await fetch(opened.upload_url, { method: opened.method, headers: opened.headers, body: new Uint8Array(file.buffer) });
  if (!put.ok) throw new Error(`The file could not be sent to the upload address (HTTP ${put.status}).`);
  return kori.post(`/v1/media/uploads/${encodeURIComponent(opened.id)}/complete`);
}
