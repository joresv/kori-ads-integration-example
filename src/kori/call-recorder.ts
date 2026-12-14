import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

/** One call to the Kori Ads API, as the "API calls" panel shows it. Secrets are masked before it is kept. */
export interface RecordedCall {
  method: string;
  path: string;
  status: number;
  durationMs: number;
  requestId: string | null;
  idempotencyKey?: string;
  replayed: boolean;
  requestBody: unknown;
  responseBody: unknown;
}

interface RawCall {
  method: string;
  url: URL;
  status: number;
  durationMs: number;
  idempotencyKey?: string;
  requestBody: unknown;
  responseBody: unknown;
  headers: Record<string, string | null>;
}

/**
 * Collects the API calls made while one page is built (AsyncLocalStorage: one list per browser request),
 * and carries them over a redirect (POST → redirect → GET) with a short-lived "flash" id in the address.
 */
export class CallRecorder {
  private static readonly storage = new AsyncLocalStorage<RecordedCall[]>();
  private static readonly flashes = new Map<string, { calls: RecordedCall[]; at: number }>();
  private static readonly SECRET_FIELDS = new Set(["secret", "access_token", "client_secret", "refresh_token"]);

  static run<T>(fn: () => T): T {
    return this.storage.run([], fn);
  }

  static current(): RecordedCall[] {
    return this.storage.getStore() ?? [];
  }

  static record(call: RawCall): void {
    const calls = this.storage.getStore();
    if (!calls) return;
    calls.push({
      method: call.method,
      path: call.url.pathname + call.url.search,
      status: call.status,
      durationMs: call.durationMs,
      requestId: call.headers["x-request-id"] ?? null,
      idempotencyKey: call.idempotencyKey,
      replayed: call.headers["idempotent-replayed"] === "true",
      requestBody: this.mask(call.requestBody),
      responseBody: this.mask(call.responseBody),
    });
  }

  /** Keeps the calls of this request for the next page (after a redirect); returns the id to put in the address. */
  static flash(): string | null {
    const calls = this.current();
    if (calls.length === 0) return null;
    const id = randomUUID();
    this.flashes.set(id, { calls: [...calls], at: Date.now() });
    for (const [key, value] of this.flashes) if (Date.now() - value.at > 10 * 60_000) this.flashes.delete(key);
    return id;
  }

  static takeFlash(id: unknown): RecordedCall[] {
    if (typeof id !== "string") return [];
    const flash = this.flashes.get(id);
    this.flashes.delete(id);
    return flash?.calls ?? [];
  }

  /** Masks secrets in a body: the webhook secret, tokens, and the one-time token of a Connect link. */
  static mask(value: unknown): unknown {
    if (Array.isArray(value)) return value.map((item) => this.mask(item));
    if (value && typeof value === "object") {
      const out: Record<string, unknown> = {};
      for (const [key, inner] of Object.entries(value)) {
        if (this.SECRET_FIELDS.has(key) && typeof inner === "string") out[key] = `${inner.slice(0, 6)}…(hidden)`;
        else if (key === "url" && typeof inner === "string" && inner.includes("#token=")) out[key] = inner.replace(/#token=.*/, "#token=…(hidden)");
        else if (key === "upload_url" && typeof inner === "string") out[key] = inner.replace(/\?.*/, "?…(signature hidden)");
        else out[key] = this.mask(inner);
      }
      return out;
    }
    return value;
  }
}
