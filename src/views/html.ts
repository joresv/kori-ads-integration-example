/** HTML that is already safe to send. Strings put into `html` templates are escaped unless they are SafeHtml. */
export class SafeHtml {
  constructor(readonly value: string) {}
  toString(): string {
    return this.value;
  }
}

type Part = SafeHtml | string | number | boolean | null | undefined | Part[];

export function escape(value: unknown): string {
  return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}

function render(part: Part): string {
  if (part === null || part === undefined || part === false) return "";
  if (Array.isArray(part)) return part.map(render).join("");
  if (part instanceof SafeHtml) return part.value;
  return escape(part);
}

/** Tagged template: html`<p>${userText}</p>` escapes userText. */
export function html(strings: TemplateStringsArray, ...parts: Part[]): SafeHtml {
  let out = strings[0];
  parts.forEach((part, index) => (out += render(part) + strings[index + 1]));
  return new SafeHtml(out);
}

/** JSON, pretty and escaped, for <pre> blocks. */
export function json(value: unknown): SafeHtml {
  return new SafeHtml(escape(JSON.stringify(value, null, 2)));
}

/**
 * Kori Ads amounts are integers in "minor units": the amount × 100, whatever the currency
 * (8 000 FCFA → 800000). Shown back here as the amount people know.
 */
export function money(amount: number | null | undefined, currency: string): string {
  if (amount === null || amount === undefined) return "—";
  return `${new Intl.NumberFormat("en", { maximumFractionDigits: 2 }).format(amount / 100)} ${currency}`;
}

export function number(value: number | null | undefined): string {
  return value === null || value === undefined ? "—" : new Intl.NumberFormat("en").format(value);
}

export function date(value: string | null | undefined): string {
  if (!value) return "—";
  return new Date(value).toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

/** Whole days until a moment; null when there is none. */
export function daysUntil(value: string | null | undefined): number | null {
  return value ? Math.floor((Date.parse(value) - Date.now()) / 86_400_000) : null;
}

const BADGES: Record<string, string> = {
  ACTIVE: "ok", READY: "ok", COMPLETED: "muted", ENABLED: "ok", SUCCEEDED: "ok", GOOD: "ok", OPERATIONAL: "ok",
  DELIVERED: "ok", CONFIRMED: "info", PLACED: "info", CANCELED: "bad", RETURNED: "bad", ok: "ok", exhausted: "warn", paused: "bad",
  PUBLISHING: "info", PROCESSING: "info", PENDING: "info", OPENED: "info", AUTHORIZED: "info", LEARNING: "info",
  PAUSED: "warn", WATCH: "warn", PAYMENT_GRACE_PERIOD: "warn", DISABLED: "warn",
  REJECTED: "bad", SUSPENDED: "bad", FAILED: "bad", POOR: "bad", TOKEN_INVALID: "bad", DISCONNECTED: "muted", EXPIRED: "muted",
};

export function badge(status: string | null | undefined): SafeHtml {
  if (!status) return html`<span class="badge muted">—</span>`;
  return html`<span class="badge ${BADGES[status] ?? "muted"}">${status}</span>`;
}
