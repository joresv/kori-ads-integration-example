import { html } from "../views/html.js";
import { idempotencyField, list, optional, text } from "./helpers.js";

/** What the draft form needs, read from the API: the setup of the ad account, the seller's Pages, pixels, ready media, countries. */
export interface FormContext {
  merchantId: string;
  adAccountId: string;
  setup: any;
  pages: any[];
  pixels: any[];
  media: any[];
  countries: any[];
}


/** The draft form, filled with a draft's current values when editing. Amounts are typed in the currency and sent ×100. */
export function draftForm(context: FormContext, draft: any | null, action: string) {
  const { setup } = context;
  const currency = setup.currency;
  const goal = draft?.objective ? `${draft.objective}|${draft.destination ?? ""}` : "MESSAGES|WHATSAPP";
  const goals = setup.objectives.flatMap((objective: any) =>
    objective.destinations.length === 0 ? [`${objective.objective}|`] : objective.destinations.map((destination: string) => `${objective.objective}|${destination}`),
  );
  const buttons = Object.entries(setup.calls_to_action ?? {}).flatMap(([destination, values]) => (values as string[]).map((value) => ({ destination, value })));
  const chosenMedia = new Set((draft?.media ?? []).map((media: any) => media.id));
  const chosenCountries = new Set(draft?.targeting?.countries ?? []);
  const budget = draft?.budget?.amount ?? setup.budget.recommended;
  return html`<form method="post" action="${action}" class="form">
  <input type="hidden" name="merchant_id" value="${context.merchantId}">
  <input type="hidden" name="ad_account_id" value="${context.adAccountId}">
  <input type="hidden" name="step" value="${draft?.step ?? 1}">
  ${draft ? "" : idempotencyField()}
  <fieldset><legend>The ad</legend>
    <label>Campaign name <input name="name" required maxlength="${setup.text_limits.name}" value="${draft?.name ?? ""}" placeholder="Christmas dresses"></label>
    <label>Goal and where people go <select name="goal">${goals.map((value: string) => html`<option value="${value}" ${value === goal ? "selected" : ""}>${value.replace("|", " → ") || value}</option>`)}</select></label>
    <label>Facebook Page <select name="page_id">${context.pages.map((page) => html`<option value="${page.id}" ${draft?.page_id === page.id ? "selected" : ""}>${page.name} (${page.id})</option>`)}</select></label>
    <label>Pixel (sales on a website) <select name="pixel_id"><option value="">none</option>${context.pixels.map((pixel) => html`<option value="${pixel.id}" ${draft?.pixel_id === pixel.id ? "selected" : ""}>${pixel.name} (${pixel.id})</option>`)}</select></label>
    <label>Optimization event <select name="optimization_event"><option value="">default</option>${(setup.optimization_events ?? []).map((event: string) => html`<option ${draft?.optimization_event === event ? "selected" : ""}>${event}</option>`)}</select></label>
  </fieldset>
  <fieldset><legend>The product</legend>
    <label>Product name <input name="product_name" maxlength="${setup.text_limits.product_name}" value="${draft?.product?.name ?? ""}" placeholder="Red wax dress"></label>
    <label>Price (${currency}) <input name="product_price" type="number" min="0" step="any" value="${draft?.product?.price != null ? draft.product.price / 100 : ""}"></label>
    <label>Product page (https) <input name="product_url" type="url" value="${draft?.product?.url ?? ""}"></label>
    <label>Phone for orders <input name="product_phone" value="${draft?.product?.phone ?? ""}" placeholder="+2250700000000"></label>
  </fieldset>
  <fieldset><legend>Media (READY ones of this ad account)</legend>
    ${context.media.length === 0 ? html`<p class="muted">No READY media for this ad account: <a href="/media?merchant_id=${context.merchantId}">send one</a> first.</p>` : ""}
    <div class="media-pick">${context.media.map((media) => html`<label><input type="checkbox" name="media_ids" value="${media.id}" ${chosenMedia.has(media.id) ? "checked" : ""}> ${media.name} <code>${media.id}</code> (${media.kind})</label>`)}</div>
    <p class="muted">The budget limits how many media a campaign may carry: ${setup.media_tiers.map((tier: any) => `${tier.max} up to ${tier.up_to === null ? "any budget" : `${tier.up_to / 100} ${currency}`}`).join(" · ")}.</p>
  </fieldset>
  <fieldset><legend>The words</legend>
    <label>Text <textarea name="text" maxlength="${setup.text_limits.text}" rows="3">${draft?.creative?.text ?? ""}</textarea></label>
    <label>Headline <input name="headline" maxlength="${setup.text_limits.headline}" value="${draft?.creative?.headline ?? ""}"></label>
    <label>Button <select name="call_to_action">${buttons.map((button) => html`<option value="${button.value}" ${draft?.creative?.call_to_action === button.value ? "selected" : ""}>${button.value} (${button.destination})</option>`)}</select></label>
  </fieldset>
  <fieldset><legend>Who sees it</legend>
    <label>Countries <select name="countries" multiple size="6">${context.countries.map((country) => html`<option value="${country.code}" ${chosenCountries.has(country.code) ? "selected" : ""}>${country.names.en} (${country.code})</option>`)}</select></label>
    <label>Age from <input name="age_min" type="number" min="${setup.targeting_limits.age_min}" max="${setup.targeting_limits.age_max}" value="${draft?.targeting?.age_min ?? setup.targeting_limits.age_min}"></label>
    <label>to <input name="age_max" type="number" min="${setup.targeting_limits.age_min}" max="${setup.targeting_limits.age_max}" value="${draft?.targeting?.age_max ?? setup.targeting_limits.age_max}"></label>
    <label>Gender <select name="gender">${["ALL", "FEMALE", "MALE"].map((gender) => html`<option ${draft?.targeting?.gender === gender ? "selected" : ""}>${gender}</option>`)}</select></label>
  </fieldset>
  <fieldset><legend>Budget and dates</legend>
    <label>Daily budget (${currency}) <input name="budget" type="number" required min="${setup.budget.min_daily / 100}" step="${setup.budget.step / 100}" value="${budget / 100}"></label>
    <p class="muted">Facebook's minimum for this account: ${setup.budget.min_daily / 100} ${currency}; recommended ${setup.budget.recommended / 100} ${currency}. Sent ×100 (minor units).</p>
    <label>First day <input name="start_date" type="date" value="${draft?.start_date ?? ""}"></label>
    <label>Days (1–${setup.budget.max_days}) <input name="days" type="number" min="1" max="${setup.budget.max_days}" value="${draft?.days ?? 7}"></label>
  </fieldset>
  <button>${draft ? "Save the draft (PUT)" : "Create the draft"}</button>
</form>`;
}

/** The draft body the API expects, from the form. Empty fields are left out (POST) or emptied (PUT replaces the whole draft). */
export function draftBody(form: Record<string, unknown>) {
  const [objective, destination] = text(form.goal).split("|");
  const price = optional(form.product_price);
  return {
    name: optional(form.name),
    step: Number(form.step) || 1,
    objective: objective || null,
    destination: destination || null,
    page_id: optional(form.page_id),
    pixel_id: optional(form.pixel_id),
    optimization_event: optional(form.optimization_event) ?? null,
    product: {
      name: optional(form.product_name),
      price: price === undefined ? undefined : Math.round(Number(price) * 100),
      url: optional(form.product_url),
      phone: optional(form.product_phone),
    },
    media_ids: list(form.media_ids),
    creative: { text: optional(form.text), headline: optional(form.headline), call_to_action: optional(form.call_to_action) },
    targeting: {
      countries: list(form.countries),
      age_min: Number(form.age_min) || undefined,
      age_max: Number(form.age_max) || undefined,
      gender: optional(form.gender),
    },
    budget: { kind: "DAILY", amount: Math.round(Number(form.budget) * 100) },
    start_date: optional(form.start_date),
    days: Number(form.days) || undefined,
  };
}
