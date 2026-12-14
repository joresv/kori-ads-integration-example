import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";

process.env.NODE_ENV = "test";
process.env.APP_URL = "https://demo.example";
process.env.APP_PASSWORD = "demo-password";
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "tikala-"));

const { app } = await import("../src/server.js");
let server: Server;
let port: number;
before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  port = (server.address() as { port: number }).port;
});
after(() => server.close());

function get(path: string, authorization?: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { Host: "demo.example" };
    if (authorization) headers.Authorization = authorization;
    const call = request({ host: "127.0.0.1", port, path, headers }, (response) => {
      response.resume();
      resolve(response.statusCode ?? 0);
    });
    call.on("error", reject);
    call.end();
  });
}

const basic = (password: string) => `Basic ${Buffer.from(`any:${password}`).toString("base64")}`;

test("with APP_PASSWORD, a page asks for it", async () => {
  assert.equal(await get("/sellers"), 401);
  assert.equal(await get("/sellers", basic("wrong")), 401);
  assert.equal(await get("/sellers", basic("demo-password")), 200);
});

test("the webhook receiver never asks for it (its signature protects it)", async () => {
  const status = await new Promise<number>((resolve, reject) => {
    const call = request({ host: "127.0.0.1", port, path: "/webhooks/kori-ads", method: "POST", headers: { Host: "demo.example", "Content-Type": "application/json" } }, (response) => {
      response.resume();
      resolve(response.statusCode ?? 0);
    });
    call.on("error", reject);
    call.end("{}");
  });
  assert.equal(status, 400); // refused for its missing signature, not for a password
});
