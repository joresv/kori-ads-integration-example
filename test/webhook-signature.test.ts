import { test } from "node:test";
import assert from "node:assert/strict";
import { WebhookSignature } from "../src/kori/webhook-signature.js";

const secret = "whsec_test_secret";
const body = JSON.stringify({ id: "evt_1", object: "event", type: "webhook.test", data: {} });
const now = Date.UTC(2026, 11, 14, 10, 0, 0);
const t = Math.floor(now / 1000);

test("accepts a delivery signed as documented: HMAC-SHA256 of `<t>.<raw body>`", () => {
  const header = `t=${t},v1=${WebhookSignature.sign(body, t, secret)}`;
  assert.deepEqual(WebhookSignature.verify(body, header, secret, now), { valid: true });
});

test("refuses a changed body", () => {
  const header = `t=${t},v1=${WebhookSignature.sign(body, t, secret)}`;
  assert.equal(WebhookSignature.verify(body.replace("webhook.test", "campaign.published"), header, secret, now).valid, false);
});

test("refuses another secret", () => {
  const header = `t=${t},v1=${WebhookSignature.sign(body, t, "whsec_other")}`;
  assert.equal(WebhookSignature.verify(body, header, secret, now).valid, false);
});

test("refuses a timestamp more than 5 minutes away", () => {
  const old = t - 301;
  const header = `t=${old},v1=${WebhookSignature.sign(body, old, secret)}`;
  assert.deepEqual(WebhookSignature.verify(body, header, secret, now), { valid: false, reason: "timestamp more than 5 minutes away" });
});

test("refuses a missing or malformed header", () => {
  assert.equal(WebhookSignature.verify(body, undefined, secret, now).valid, false);
  assert.equal(WebhookSignature.verify(body, "garbage", secret, now).valid, false);
  assert.equal(WebhookSignature.verify(body, `t=${t},v1=abc`, secret, now).valid, false);
});
