import type { Request, RequestHandler, Response } from "express";
import { CallRecorder } from "../kori/call-recorder.js";
import { config } from "../config.js";
import { html, type SafeHtml } from "../views/html.js";
import { KoriAdsClient, KoriProblem } from "../kori/client.js";
import { page, problemBox } from "../views/layout.js";

export interface Screen {
  title: string;
  active?: string;
  body: SafeHtml;
  refreshSeconds?: number;
}

/**
 * A GET page. Every Kori Ads call made while building it is listed in the "API calls" panel,
 * with those of the action that redirected here (`?calls=`).
 */
export function screen(build: (req: Request, res: Response) => Promise<Screen>): RequestHandler {
  return (req, res) =>
    CallRecorder.run(async () => {
      const earlier = CallRecorder.takeFlash(req.query.calls);
      const notice = typeof req.query.notice === "string" ? req.query.notice : null;
      try {
        const built = await build(req, res);
        res.send(page({ ...built, calls: [...earlier, ...CallRecorder.current()], notice }));
      } catch (error) {
        res.status(error instanceof KoriProblem ? error.status : 500).send(page({ title: "Error", body: problemBox(error), calls: [...earlier, ...CallRecorder.current()], notice }));
      }
    });
}

/**
 * A form's POST: does its Kori Ads calls, then redirects to the page to show (POST → redirect → GET),
 * carrying the calls over. On an error, shows it with the calls, and a link back.
 */
export function action(run: (req: Request) => Promise<{ to: string; notice?: string }>): RequestHandler {
  return (req, res) =>
    CallRecorder.run(async () => {
      try {
        const { to, notice } = await run(req);
        res.redirect(303, withFlash(to, notice));
      } catch (error) {
        const referer = req.get("referer") ?? "";
        const back = URL.canParse(referer) && new URL(referer).origin === new URL(config.appUrl).origin ? referer : "/"; // only our own pages
        const body = html`<h1>That did not work</h1>${problemBox(error)}<p><a class="button" href="${back}">← Back</a></p>`;
        res.status(error instanceof KoriProblem ? error.status : 500).send(page({ title: "Error", body, calls: CallRecorder.current() }));
      }
    });
}

export function withFlash(to: string, notice?: string): string {
  const url = new URL(to, "http://local");
  const flash = CallRecorder.flash();
  if (flash) url.searchParams.set("calls", flash);
  if (notice) url.searchParams.set("notice", notice);
  return url.pathname + url.search;
}

/** Runs a Kori Ads call for one part of a page: on an error, that part shows the problem and the rest of the page still works. */
export async function part<T>(load: () => Promise<T>, show: (value: T) => SafeHtml): Promise<SafeHtml> {
  try {
    return show(await load());
  } catch (error) {
    return problemBox(error);
  }
}

/**
 * The Idempotency-Key of a form, made when the form is shown: a double click or a resubmitted form
 * sends the same key again, and Kori Ads answers with what it already created instead of creating twice.
 */
export function idempotencyField(): SafeHtml {
  return html`<input type="hidden" name="idempotency_key" value="${KoriAdsClient.newIdempotencyKey()}">`;
}

export function idempotencyKeyOf(req: Request): string {
  const key = text(req.body?.idempotency_key);
  return /^[\x21-\x7e]{1,255}$/.test(key) ? key : KoriAdsClient.newIdempotencyKey();
}

export function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function optional(value: unknown): string | undefined {
  const trimmed = text(value);
  return trimmed === "" ? undefined : trimmed;
}

/** A string query/body parameter as a list (checkboxes send one value or several). */
export function list(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String).filter(Boolean);
  return typeof value === "string" && value ? [value] : [];
}

export function param(req: Request, name: string): string {
  return String(req.params[name]);
}
