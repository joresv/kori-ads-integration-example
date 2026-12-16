import express from "express";
import { fileURLToPath } from "node:url";
import { config } from "./config.js";
import { LocalOnlyGuard } from "./guard.js";
import { campaignRoutes } from "./routes/campaigns.js";
import { developerRoutes } from "./routes/developers.js";
import { mediaRoutes } from "./routes/media.js";
import { merchantRoutes } from "./routes/merchants.js";
import { creditRoutes } from "./routes/credits.js";
import { orderRoutes } from "./routes/orders.js";
import { overviewRoutes } from "./routes/overview.js";
import { sellerRoutes } from "./routes/sellers.js";
import { webhookReceiver, webhookRoutes } from "./routes/webhooks.js";

export const app = express();
app.disable("x-powered-by");
app.use(LocalOnlyGuard.middleware());

// The webhook receiver reads its raw body itself (signature check): it comes before the form parser.
app.use(webhookReceiver);
app.use(express.urlencoded({ extended: true, limit: "1mb" }));
app.use(express.static(fileURLToPath(new URL("../public", import.meta.url))));

app.use(overviewRoutes, sellerRoutes, merchantRoutes, mediaRoutes, campaignRoutes, orderRoutes, creditRoutes, webhookRoutes, developerRoutes);

// Listens on this machine only (127.0.0.1). A tunnel for webhooks reaches it; the local network does not.
if (process.env.NODE_ENV !== "test") app.listen(config.port, config.host, () => {
  console.log(`Tikala × Kori Ads example on ${config.appUrl}`);
  console.log(`Kori Ads API: ${config.kori.apiUrl} — key ${config.hasKey ? "configured" : "missing (see .env.example)"}`);
  if (!config.webhookUrl) console.log("Webhooks: set PUBLIC_URL to a public https tunnel to receive them.");
});
