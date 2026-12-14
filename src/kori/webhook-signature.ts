import { createHmac, timingSafeEqual } from "node:crypto";

export type SignatureCheck = { valid: true } | { valid: false; reason: string };

/**
 * Checks the `KoriAds-Signature: t=<unix seconds>,v1=<hex>` header of a webhook, as the Kori Ads docs say:
 * HMAC-SHA256 of `<t>.<raw body>` with the endpoint's secret (`whsec_…`), compared in constant time,
 * and a `t` more than 5 minutes away from our clock is refused (a replayed old delivery).
 * The raw body must be the exact bytes received: parsing then re-serializing the JSON would change the signature.
 */
export class WebhookSignature {
  static readonly TOLERANCE_SECONDS = 300;

  static verify(rawBody: string | Buffer, header: string | undefined, secrets: string | string[], now = Date.now()): SignatureCheck {
    const candidates = (Array.isArray(secrets) ? secrets : [secrets]).filter(Boolean);
    if (candidates.length === 0) return { valid: false, reason: "no webhook secret configured" };
    if (!header) return { valid: false, reason: "no KoriAds-Signature header" };
    const parts = new Map<string, string>();
    for (const piece of header.split(",")) {
      const at = piece.indexOf("=");
      if (at > 0) parts.set(piece.slice(0, at).trim(), piece.slice(at + 1).trim());
    }
    const timestamp = Number(parts.get("t"));
    const received = parts.get("v1") ?? "";
    if (!Number.isFinite(timestamp) || !received) return { valid: false, reason: "malformed KoriAds-Signature header" };
    if (Math.abs(now / 1000 - timestamp) > this.TOLERANCE_SECONDS) return { valid: false, reason: "timestamp more than 5 minutes away" };
    // Several secrets when we have several endpoints (each signs with its own): any one may match.
    const same = candidates.some((secret) => {
      const expected = this.sign(rawBody, timestamp, secret);
      return expected.length === received.length && timingSafeEqual(Buffer.from(expected), Buffer.from(received));
    });
    return same ? { valid: true } : { valid: false, reason: "signature does not match" };
  }

  /** The `v1` value Kori Ads computes. Also used by the tests to build a signed delivery. */
  static sign(rawBody: string | Buffer, timestamp: number, secret: string): string {
    return createHmac("sha256", secret).update(`${timestamp}.`, "utf8").update(rawBody).digest("hex");
  }
}
