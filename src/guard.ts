import type { RequestHandler } from "express";
import { timingSafeEqual } from "node:crypto";
import { config } from "./config.js";

/**
 * This example has no login: it is a back office for one developer, on their own machine.
 * - Only the webhook receiver may be reached from elsewhere (the tunnel): every other page answers
 *   only when the browser asks for APP_URL's own host (a request through the tunnel or the local network gets 404).
 * - Forms are only accepted from our own pages (Origin / Sec-Fetch-Site), so another website open in the
 *   same browser cannot post to them (cross-site request forgery).
 * - With APP_PASSWORD set (a demo on a server), every page asks for it (HTTP Basic, any user name).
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
      if (config.appPassword && !this.passwordGiven(req.get("authorization"))) {
        res.set("WWW-Authenticate", 'Basic realm="Tikala demo", charset="UTF-8"').status(401).send("Password required.");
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

  private static passwordGiven(header: string | undefined): boolean {
    if (!header?.startsWith("Basic ")) return false;
    const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
    const given = Buffer.from(decoded.slice(decoded.indexOf(":") + 1));
    const expected = Buffer.from(config.appPassword);
    return given.length === expected.length && timingSafeEqual(given, expected);
  }
}
