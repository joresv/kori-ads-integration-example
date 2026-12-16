import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, request, type Server } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** A stand-in for Kori Ads: gives a token, keeps the order events it receives, and can be told to fail. */
const received: any[] = [];
let failing = false;
const api = createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/v1/oauth/token") return res.end(JSON.stringify({ access_token: "test", expires_in: 900, scope: "merchants:write" }));
    if (failing) return res.writeHead(422).end(JSON.stringify({ code: "order.campaign_unknown", title: "Unknown", detail: "Unknown campaign" }));
    received.push(JSON.parse(body));
    res.end("{}");
  });
});
await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));

process.env.NODE_ENV = "test";
process.env.APP_URL = "http://localhost:3998";
process.env.APP_PASSWORD = "";
process.env.KORI_API_URL = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
process.env.KORI_CLIENT_ID = "cli_test";
process.env.KORI_CLIENT_SECRET = "test";
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "tikala-"));

const { app } = await import("../src/server.js");
const { store } = await import("../src/store.js");
const CAMPAIGN = `cmp_${"0a".repeat(16)}`;

let server: Server;
before(async () => {
  store.linkMerchant("seller_awa", "mer_awa");
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
});
after(() => {
  server.close();
  api.close();
});

function post(path: string, fields: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const body = new URLSearchParams(fields).toString();
    const headers = { Host: "localhost:3998", Origin: "http://localhost:3998", "Content-Type": "application/x-www-form-urlencoded", "Content-Length": Buffer.byteLength(body) };
    const call = request({ host: "127.0.0.1", port: (server.address() as { port: number }).port, path, method: "POST", headers }, (response) => {
      response.resume();
      resolve(response.statusCode ?? 0);
    });
    call.on("error", reject);
    call.end(body);
  });
}

const buy = (fields = {}) => post("/shop/seller_awa/orders", { buyer: "Fatou", amount: "15000", currency: "XOF", utm_campaign: CAMPAIGN, ...fields });

test("an order from an ad is reported with its campaign, ×100, and never the buyer's name", async () => {
  assert.equal(await buy(), 303);
  const event = received.at(-1);
  assert.equal(event.status, "PLACED");
  assert.equal(event.campaign_id, CAMPAIGN);
  assert.equal(event.amount, 1500000);
  assert.equal(event.order, store.orders()[0].reference);
  assert.ok(!JSON.stringify(event).includes("Fatou"));
});

test("a cancellation is reported with its reason; nothing can follow it", async () => {
  const { reference } = store.orders()[0];
  await post(`/orders/${reference}/status`, { status: "CANCELED", reason: "buyer_unreachable" });
  assert.equal(received.at(-1).status, "CANCELED");
  assert.equal(received.at(-1).reason, "buyer_unreachable");
  const count = received.length;
  await post(`/orders/${reference}/status`, { status: "DELIVERED" });
  assert.equal(store.order(reference)?.status, "CANCELED");
  assert.equal(received.length, count);
});

test("a refused report never loses the order: it is sent again later", async () => {
  failing = true;
  await buy();
  const { reference } = store.orders()[0];
  assert.equal(store.order(reference)?.reportError, "order.campaign_unknown");
  failing = false;
  await post(`/orders/${reference}/report`, {});
  assert.equal(store.order(reference)?.reportError, null);
  assert.equal(received.at(-1).order, reference);
});

test("a utm_campaign that is not a campaign id is ignored", async () => {
  await buy({ utm_campaign: "<script>" });
  assert.equal("campaign_id" in received.at(-1), false);
});

test("a seller not connected to Facebook: the order is kept, nothing is sent", async () => {
  const count = received.length;
  await post("/shop/seller_koffi/orders", { buyer: "Ama", amount: "9000", currency: "XOF" });
  assert.equal(store.orders()[0].sellerId, "seller_koffi");
  assert.equal(received.length, count);
});
