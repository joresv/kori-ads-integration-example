/**
 * npm run check — checks the key in .env without starting the app:
 * gets a token, reads GET /v1/application, and lists the first merchants. Prints no secret.
 */
import { config } from "../src/config.js";
import { kori, KoriProblem } from "../src/kori/client.js";

async function main(): Promise<void> {
  console.log(`API: ${config.kori.apiUrl}`);
  const status = await kori.getPublic("/v1/status");
  console.log(`Service status: ${status.status}`);
  if (!config.hasKey) {
    console.log("No key: set KORI_CLIENT_ID and KORI_CLIENT_SECRET in .env (see .env.example).");
    process.exitCode = 1;
    return;
  }
  const application = await kori.get("/v1/application");
  console.log(`Application ${application.id} (${application.environment})`);
  console.log(`Rights: ${application.scopes.join(" ")}`);
  const merchants = await kori.get("/v1/merchants", { limit: 5 });
  console.log(`Merchants: ${merchants.data.length}${merchants.has_more ? "+" : ""}`);
  console.log(`Connect return address to register in the console: ${config.connectReturnUrl}`);
}

main().catch((error) => {
  if (error instanceof KoriProblem) console.error(`Refused: ${error.status} ${error.code} — ${error.detail} (request ${error.requestId})`);
  else console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
