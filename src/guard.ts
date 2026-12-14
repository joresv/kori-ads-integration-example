import type { RequestHandler } from "express";
import { config } from "./config.js";

/**
 * This example has no login: it is a back office for one developer, on their own machine.
 * - Only the webhook receiver may be reached from elsewhere (the tunnel): every other page answers
 *   only when the browser asks for APP_URL's own host (a request through the tunnel or the local network gets 404).
 * - Forms are only accepted from our own pages (Origin / Sec-Fetch-Site), so another website open in the
 *   same browser cannot post to them (cross-site request forgery).
 * A real platform puts its own login and CSRF protection in front of these screens instead.
 */
export class LocalOnlyGuard {
  static readonly RECEIVER = "/webhooks/kori-ads";

  static middleware(): RequestHandler {
    const own = new URL(config.appUrl);
    return (req, res, next) => {
      if (req.path === this.RECEIVER) return next();
      if (req.get("host") !== own.host) {
        res.status(404).send("Not found");
        return;
      }
      if (req.method !== "GET" && req.method !== "HEAD") {
        const origin = req.get("origin");
        const site = req.get("sec-fetch-site");
        const sameOrigin = origin ? origin === own.origin : site === undefined || site === "same-origin" || site === "none";
        if (!sameOrigin) {
          res.status(403).send("Forms are only accepted from this app's own pages.");
          return;
        }
      }
      next();
    };
  }
}
