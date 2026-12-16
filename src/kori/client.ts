import { randomUUID } from "node:crypto";
import { config } from "../config.js";
import { CallRecorder } from "./call-recorder.js";

/** An error answer of the Kori Ads API: an RFC 9457 problem (`application/problem+json`). Branch on `code`, never on `detail`. */
export class KoriProblem extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly title: string,
    readonly detail: string,
    readonly requestId: string | null,
    readonly body: unknown,
    readonly retryAfter: string | null,
  ) {
    super(`${status} ${code}: ${detail}`);
  }
}

/** Raised before any call when KORI_CLIENT_ID / KORI_CLIENT_SECRET are missing. */
export class MissingKeyError extends Error {
  constructor() {
    super("No Kori Ads key yet: set KORI_CLIENT_ID and KORI_CLIENT_SECRET in .env, then restart.");
  }
}

type Query = Record<string, string | number | undefined | null>;

interface CallOptions {
  query?: Query;
  json?: unknown;
  form?: FormData;
  /** Calls that create something take one: a retry with the same key gives the same answer instead of creating twice. */
  idempotencyKey?: string;
  headers?: Record<string, string>;
  /** For the few routes that need no token (status, reference lists). */
  anonymous?: boolean;
}

/** A list page: `data`, `has_more`, and you ask the next one with `starting_after` = the last id. */
export interface Page<T> {
  data: T[];
  has_more: boolean;
  [other: string]: unknown;
}

/**
 * A small client for the Kori Ads API, the only place that talks to it.
 * - gets an access token with the key (OAuth 2.0 client credentials) and asks for a new one before it ends;
 * - sends JSON, reads JSON, turns error answers into KoriProblem;
 * - records every call (without the token) so each screen can show which call it made.
 */
export class KoriAdsClient {
  private token: { value: string; expiresAt: number; scope: string } | null = null;
  private pendingToken: Promise<string> | null = null;

  constructor(
    private readonly baseUrl = config.kori.apiUrl,
    private readonly clientId = config.kori.clientId,
    private readonly clientSecret = config.kori.clientSecret,
  ) {}

  get(path: string, query?: Query, headers?: Record<string, string>) {
    return this.call("GET", path, { query, headers });
  }
  /** A GET without token: /v1/status and /v1/reference/… are public. */
  getPublic(path: string, query?: Query) {
    return this.call("GET", path, { query, anonymous: true });
  }
  post(path: string, options: CallOptions = {}) {
    return this.call("POST", path, options);
  }
  put(path: string, json: unknown) {
    return this.call("PUT", path, { json });
  }
  patch(path: string, json: unknown) {
    return this.call("PATCH", path, { json });
  }
  delete(path: string) {
    return this.call("DELETE", path, {});
  }

  /** A file (a media's image or video) instead of JSON. */
  async download(path: string): Promise<{ type: string; bytes: Buffer }> {
    const response = await fetch(this.baseUrl + path, { headers: { Authorization: `Bearer ${await this.accessToken()}` }, signal: AbortSignal.timeout(60_000) });
    if (!response.ok) throw KoriAdsClient.problem(response, safeJson(await response.text()));
    return { type: (response.headers.get("content-type") ?? "").split(";")[0].trim(), bytes: Buffer.from(await response.arrayBuffer()) };
  }

  /** A fresh Idempotency-Key. Keep it with what you are creating if you may retry after a network cut. */
  static newIdempotencyKey(): string {
    return randomUUID();
  }

  /** One call of the API, with the token. Returns the parsed body (null for 204). Throws KoriProblem on 4xx/5xx. */
  async call(method: string, path: string, options: CallOptions = {}): Promise<any> {
    const token = options.anonymous ? null : await this.accessToken();
    const url = new URL(this.baseUrl + path);
    for (const [name, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined && value !== null && value !== "") url.searchParams.set(name, String(value));
    }
    const headers: Record<string, string> = { Accept: "application/json", ...options.headers };
    if (token) headers.Authorization = `Bearer ${token}`;
    let body: string | FormData | undefined;
    if (options.json !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(options.json);
    } else if (options.form) {
      body = options.form; // fetch sets the multipart Content-Type with its boundary
    }
    if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey;
    return this.send(method, url, headers, body, options);
  }

  /** The access token, from the cache while it has more than a minute left. Tokens last 15 minutes; there is no refresh token. */
  async accessToken(): Promise<string> {
    if (!this.clientId || !this.clientSecret) throw new MissingKeyError();
    if (this.token && this.token.expiresAt - Date.now() > 60_000) return this.token.value;
    this.pendingToken ??= this.fetchToken().finally(() => (this.pendingToken = null));
    return this.pendingToken;
  }

  /** The rights (scopes) of the current token, once one was obtained. */
  get scopes(): string[] {
    return this.token?.scope.split(" ").filter(Boolean) ?? [];
  }

  private async fetchToken(): Promise<string> {
    const url = new URL(`${this.baseUrl}/v1/oauth/token`);
    const basic = Buffer.from(`${this.clientId}:${this.clientSecret}`).toString("base64");
    const headers = { Authorization: `Basic ${basic}`, "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" };
    const answer = await this.send("POST", url, headers, "grant_type=client_credentials", {});
    this.token = { value: answer.access_token, expiresAt: Date.now() + answer.expires_in * 1000, scope: answer.scope ?? "" };
    return this.token.value;
  }

  private async send(method: string, url: URL, headers: Record<string, string>, body: string | FormData | undefined, options: CallOptions): Promise<any> {
    const started = Date.now();
    let response: Response;
    try {
      response = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(30_000) });
    } catch (error) {
      CallRecorder.record({ method, url, status: 0, durationMs: Date.now() - started, requestBody: describeBody(options, body), responseBody: String(error), headers: {} });
      throw error;
    }
    const text = await response.text();
    const parsed = text ? safeJson(text) : null;
    CallRecorder.record({
      method,
      url,
      status: response.status,
      durationMs: Date.now() - started,
      idempotencyKey: options.idempotencyKey,
      requestBody: describeBody(options, body),
      responseBody: parsed,
      headers: {
        "x-request-id": response.headers.get("x-request-id"),
        "idempotent-replayed": response.headers.get("idempotent-replayed"),
        "retry-after": response.headers.get("retry-after"),
      },
    });
    if (!response.ok) throw KoriAdsClient.problem(response, parsed);
    return parsed;
  }

  private static problem(response: Response, parsed: unknown): KoriProblem {
    const problem = (parsed ?? {}) as Record<string, any>;
    return new KoriProblem(
      response.status,
      problem.code ?? problem.error ?? "unknown",
      problem.title ?? response.statusText,
      problem.detail ?? (typeof parsed === "string" ? parsed : ""),
      problem.request_id ?? response.headers.get("x-request-id"),
      parsed,
      response.headers.get("retry-after"),
    );
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** What the call panel shows of the request body: JSON as is, a form as its fields (files by name and size), never the key. */
function describeBody(options: CallOptions, body: string | FormData | undefined): unknown {
  if (options.json !== undefined) return options.json;
  if (body instanceof FormData) {
    const fields: Record<string, string> = {};
    for (const [name, value] of body.entries()) fields[name] = typeof value === "string" ? value : `<file ${value.name}, ${value.size} bytes>`;
    return { multipart: fields };
  }
  if (typeof body === "string" && body.startsWith("grant_type")) return "grant_type=client_credentials (key sent in the Authorization: Basic header, hidden here)";
  return undefined;
}

export const kori = new KoriAdsClient();
