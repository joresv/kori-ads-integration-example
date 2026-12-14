import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";

// Before the app is loaded: a known secret, data in a temporary folder, no listening on the real port.
process.env.NODE_ENV = "test";
process.env.KORI_WEBHOOK_SECRET = "whsec_receiver_test";
process.env.APP_URL = "http://localhost:3999";
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "tikala-"));

const { app } = await import("../src/server.js");
const { WebhookSignature } = await import("../src/kori/webhook-signature.js");
const { store } = await import("../src/store.js");

let server: Server;
let base: string;
before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(() => server.close());

function deliver(body: string, secret = "whsec_receiver_test", at = Math.floor(Date.now() / 1000)) {
  return fetch(`${base}/webhooks/kori-ads`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "KoriAds-Signature": `t=${at},v1=${WebhookSignature.sign(body, at, secret)}`, "KoriAds-Delivery-Id": "whd_1" },
    body,
  });
}

const connected = JSON.stringify({
  id: "evt_test_connected", object: "event", type: "merchant.connected", created_at: new Date().toISOString(), application_id: "app_1",
  data: { merchant_id: "mer_test", external_merchant_id: "seller_awa", environment: "SANDBOX", reconnected: false },
});

test("a signed event is accepted with 200, then handled: the seller gets their merchant id", async () => {
  const response = await deliver(connected);
  assert.equal(response.status, 200);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(store.seller("seller_awa")?.merchantId, "mer_test");
  assert.equal(store.events()[0].signatureValid, true);
});

test("the same event delivered again is answered 200 and marked as a duplicate", async () => {
  const response = await deliver(connected);
  assert.equal(response.status, 200);
  assert.equal(store.events()[0].duplicate, true);
});

test("a delivery signed with another secret is refused with 400", async () => {
  const response = await deliver(connected.replace("evt_test_connected", "evt_forged"), "whsec_wrong");
  assert.equal(response.status, 400);
  assert.equal(store.events().some((event) => event.id === "evt_forged"), false); // refused deliveries are not kept
});

test("an endpoint created by the app is checked with its own secret, beside KORI_WEBHOOK_SECRET", async () => {
  store.keepWebhookSecret("we_second", "whsec_second_endpoint");
  const response = await deliver(connected.replace("evt_test_connected", "evt_second"), "whsec_second_endpoint");
  assert.equal(response.status, 200);
  store.forgetWebhookSecret("we_second");
});

test("pages answer only on APP_URL's host: through a tunnel, only the receiver is reachable", async () => {
  const response = await fetch(`${base}/sellers`); // 127.0.0.1:<port> is not APP_URL's host
  assert.equal(response.status, 404);
});

test("an old delivery (more than 5 minutes) is refused", async () => {
  const response = await deliver(connected.replace("evt_test_connected", "evt_old"), undefined, Math.floor(Date.now() / 1000) - 600);
  assert.equal(response.status, 400);
});

test("a form posted from another website is refused (cross-site request forgery)", async () => {
  const { request } = await import("node:http");
  const status = await new Promise<number>((resolve, reject) => {
    const body = "url=https://evil.example/hook&events=*";
    const call = request(`${base}/webhooks`, {
      method: "POST",
      headers: { Host: "localhost:3999", Origin: "https://evil.example", "Content-Type": "application/x-www-form-urlencoded", "Content-Length": Buffer.byteLength(body) },
    }, (response) => { response.resume(); resolve(response.statusCode ?? 0); });
    call.on("error", reject);
    call.end(body);
  });
  assert.equal(status, 403);
});
