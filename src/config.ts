import "dotenv/config";

/**
 * Everything the app reads from the environment (.env, see .env.example).
 * The client secret and the webhook secret stay on the server: they are never sent to a browser nor printed.
 */
export const config = {
  port: Number(process.env.PORT ?? 3000),
  /** The network interface to listen on: this machine only by default. */
  host: process.env.HOST ?? "127.0.0.1",
  /** Where this app runs, as the browser sees it. The Connect return address is built from it. */
  appUrl: trimSlash(process.env.APP_URL ?? `http://localhost:${process.env.PORT ?? 3000}`),
  /** Optional: a password for every page (HTTP Basic). Set it whenever the app is reachable by others (a demo server). */
  appPassword: process.env.APP_PASSWORD ?? "",
  /** A public https address that reaches this app (a tunnel), for Kori Ads to deliver webhooks. Optional. */
  publicUrl: process.env.PUBLIC_URL ? trimSlash(process.env.PUBLIC_URL) : null,
  kori: {
    apiUrl: trimSlash(process.env.KORI_API_URL ?? "https://api.koriads.com"),
    clientId: process.env.KORI_CLIENT_ID ?? "",
    clientSecret: process.env.KORI_CLIENT_SECRET ?? "",
    /** Optional: the `whsec_…` secret of your webhook endpoint. When empty, the app keeps the one it gets when it creates an endpoint. */
    webhookSecret: process.env.KORI_WEBHOOK_SECRET ?? "",
  },
  get connectReturnUrl(): string {
    return `${this.appUrl}/kori/connected`;
  },
  get webhookUrl(): string | null {
    return this.publicUrl ? `${this.publicUrl}/webhooks/kori-ads` : null;
  },
  get hasKey(): boolean {
    return Boolean(this.kori.clientId && this.kori.clientSecret);
  },
};

function trimSlash(url: string): string {
  return url.replace(/\/+$/, "");
}
