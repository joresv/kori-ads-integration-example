# Kori Ads integration example

A small, readable app that shows how a business plugs into the **[Kori Ads](https://koriads.com) public API** to run its sellers' Facebook and Instagram ads.

The business here is **Tikala**, a *fictional* shop platform. Its sellers (Awa Wax Couture, Koffi Sneakers, Mariam Beauty…) want to advertise their products. This app is Tikala's server: it connects each seller's Facebook account through Kori Ads, sends their product photos, creates and publishes their campaigns, follows the results, reports the orders their shops took, and receives Kori Ads' webhooks.

Every screen ends with an **"API calls made for this page"** panel: the exact Kori Ads calls, their bodies, status, `X-Request-Id` and `Idempotency-Key`. Read the code next to it: each route is a few lines.

> Stack on purpose: Node.js + TypeScript + Express, HTML rendered on the server, one JSON file for Tikala's own data. No framework to learn, no database to install.

## What it covers

| Screen | Kori Ads calls |
| --- | --- |
| **Overview** | `POST /v1/oauth/token` (client credentials, cached, renewed before it ends) · `GET /v1/application` · `GET /v1/status` |
| **Sellers** — connect Facebook | `POST /v1/connect-sessions` (with a random `state` and an `Idempotency-Key`) → the seller goes to its `url` → back on `/kori/connected?connect_session_id=…&state=…` → `state` checked → `GET /v1/connect-sessions/{id}` gives the `mer_…` id |
| **Seller view** (what a seller sees) | `GET /v1/merchants/{id}` · `GET /v1/campaigns?merchant_id=` · `GET /v1/insights/campaigns?campaign_ids=&days=` (the last days beside the same number before) · a "Renew" button when the Facebook access ends within 7 days (`token_expires_at`) |
| **Merchants** | `GET /v1/merchants` (cursor pagination, status filter) · `GET …/ad-accounts`, `…/pages`, `…/instagram-accounts`, `…/whatsapp-numbers`, `…/pixels`, `…/pixel` · `PATCH …/defaults` · `POST …/pixels` · `PATCH …/pixels/selection` · `GET …/pixels/{id}/health` · `DELETE /v1/merchants/{id}` |
| **Media** | `POST /v1/media` (multipart) · `POST /v1/media/uploads` → `PUT` the file → `POST …/uploads/{id}/complete` · `POST /v1/media/from-url` · `GET /v1/media` (reloads while `PROCESSING`) · `GET /v1/media/{id}/file` (through this server) · `POST /v1/media/{id}/copy` (another ad account) |
| **Campaigns** | `GET /v1/campaigns/setup` · `GET /v1/reference/countries` · `POST /v1/campaigns/drafts` · `PUT …/drafts/{id}` · `GET …/audience-estimate` · `POST …/drafts/{id}/publish` · `DELETE …/drafts/{id}` · `GET /v1/campaigns` (tabs with counts, search, pagination) |
| **Campaign** | `GET /v1/campaigns/{id}` (reloads while `PUBLISHING`) · `pause` / `resume` / `stop` / `republish` / `duplicate` · `PATCH` (daily budget) · `POST /v1/ads/{id}/pause\|resume` · `GET …/insights` · `GET …/insights/breakdowns?by=` · `GET …/funnel` · `GET …/diagnostics/latest` · `POST …/diagnostics` · `GET …/history` · Facebook's refusal in its own words (`meta_refusal`), the risks of Meta's ad rules (`policy_risks`), each fix's measured effect |
| **Orders** *(optional)* | `POST /v1/order-events`: each order's status, with the `utm_campaign` the visitor came by |
| **Credits** *(optional)* | `GET/PUT /v1/merchant-quota-policy` · `GET/PUT/DELETE /v1/merchants/{id}/campaign-quota` · `GET/POST /v1/merchants/{id}/campaign-credits` |
| **Webhooks** | receiver at `/webhooks/kori-ads` with signature check · `GET/POST /v1/webhook-endpoints` · `PATCH`, `DELETE` · `POST …/test` · `GET …/deliveries` · `POST …/redeliver` |
| **Logs & usage** | `GET /v1/usage` · `GET /v1/request-logs` (filters, pagination) · two errors on purpose, to see an RFC 9457 problem |

## Run it

You need **Node.js 20 or later** and a Kori Ads company space.

### 1. Create a SANDBOX application and a key

In the Kori Ads console: **Developers → Applications → New application**.

- Environment: **SANDBOX** (a simulated Facebook: no money is spent, results are made up).
- Rights: tick them all (`merchants:read`, `merchants:write`, `media:write`, `campaigns:read`, `campaigns:write`, `insights:read`, `webhooks:manage`).
- Return address: `http://localhost:3000/kori/connected` (exactly; `http://localhost` is accepted for development).

Then **Create a key**: you get a `client_id` (`cli_…`) and a `client_secret`, shown only once.

### 2. Configure and start

```bash
git clone https://github.com/joresv/kori-ads-integration-example.git
cd kori-ads-integration-example
npm install
cp .env.example .env      # then put KORI_CLIENT_ID and KORI_CLIENT_SECRET in .env
npm run check             # checks the key: token, application, merchants
npm start                 # http://localhost:3000
```

`npm run dev` restarts on every change.

### 3. Walk through it

1. **Sellers → Connect Facebook** on Awa Wax Couture. In SANDBOX the Facebook step is simulated: pick a test ad account and Page. You come back to Tikala, which reads the session and keeps the seller's `mer_…` id.
2. **Merchants**: their ad accounts, Pages, pixels; change the defaults.
3. **Media**: send a product photo (JPEG or PNG, at least 600 px wide). Wait until it is `READY` (the page reloads).
4. **Campaigns → New campaign**: the form is built from `GET /v1/campaigns/setup` (currency, goals, buttons, minimum budget). Create the draft, look at the audience estimate, **Publish**. The campaign page reloads until it is `ACTIVE`.
5. **Seller view** (click the shop's name): what Awa sees — her ads, what they spent, what they brought.
6. **Orders**: from a campaign whose ads lead to a website, click "Visit the shop from this ad", order, then confirm, deliver or cancel. The campaign's funnel follows.
7. **Logs & usage**: your calls as Kori Ads logged them, and what an error looks like.

### 4. Receive webhooks (optional)

Kori Ads delivers events only to a **public https** address. Open a tunnel to your machine, for example:

```bash
npx cloudflared tunnel --url http://127.0.0.1:3000
```

Through the tunnel, **only the receiver** (`/webhooks/kori-ads`) answers: every other page replies 404 unless it is asked on `APP_URL`'s own host, because this example has no login (see [Security of the example itself](#security-of-the-example-itself)).

Put the address it prints in `.env` as `PUBLIC_URL`, restart, then on **Webhooks → Create an endpoint**. The answer holds the endpoint's secret (`whsec_…`, shown once): the app keeps it in `data/` (git-ignored) to check signatures. Click **Send a test event**: it appears under "Events received here" with its signature checked.

## Report the orders, or the campaigns cannot be truly optimised

This step is **optional**: without it, campaigns run and are judged on Facebook's figures. But Facebook does not know whether an order was confirmed, delivered, canceled or returned, and with cash on delivery that is what tells a good ad from a bad one. Only your platform knows. So if you want your sellers' campaigns optimised, send it ([`src/routes/orders.ts`](src/routes/orders.ts)):

1. Ads to a website carry `utm_source=kori_ads`, `utm_campaign=cmp_…`, `utm_content=ad_…`: keep `utm_campaign` with the order.
2. At each change of status, `POST /v1/order-events`. Never the buyer's name, phone or address.
3. A failed report must not block the shop: keep the order, send the report again. Repeating is safe, the newest `occurred_at` wins.

The audit can then flag campaigns whose orders fail too often, or whose delivered orders bring in less than the ads cost.

## Going LIVE

Create a **LIVE** application in the console, with its own key and return address (your real `https://` address), and put its key in the environment. **The code does not change.** In LIVE, sellers link their real Facebook accounts and their campaigns spend real money from their own ad accounts.

## Things worth copying

- **The key never reaches a browser.** Only the server calls Kori Ads ([`src/kori/client.ts`](src/kori/client.ts)); the token is cached and renewed a minute before its 15 minutes end (there is no refresh token). Nothing logs or shows the key, the token or the webhook secret.
- **Connect `state`.** A random value per session, kept on the server, checked on return and used once ([`src/routes/sellers.ts`](src/routes/sellers.ts)). A return without it is refused. A real platform also ties it to the logged-in seller's session.
- **Idempotency.** Calls that create something send an `Idempotency-Key` (a UUID), made when the form is shown and sent with it: a double click, a resubmitted form or a retry after a network cut gives the same answer (`Idempotent-Replayed: true`) instead of a second campaign.
- **Errors are RFC 9457 problems** (`application/problem+json`): branch on `code` (`campaign.budget_below_minimum`), show `detail` to people, quote `request_id` to support ([`KoriProblem`](src/kori/client.ts)).
- **Cursor pagination.** `limit` and `starting_after` = the last id received, while `has_more` is true ([`pager`](src/views/layout.ts)).
- **Amounts are integers ×100** in the ad account's currency, even for currencies without decimals: 3 500 FCFA is sent as `350000`.
- **Asynchronous work.** Media are `PROCESSING` then `READY`; campaigns are `PUBLISHING` then `ACTIVE` or `REJECTED`. Read them again every few seconds, or wait for the webhook.
- **Files behind the token.** A media is shown through this server (`/media/:id/file`), which adds the token: the browser never has it ([`src/routes/media.ts`](src/routes/media.ts)).
- **Webhook signature** ([`src/kori/webhook-signature.ts`](src/kori/webhook-signature.ts)): `KoriAds-Signature: t=<unix seconds>,v1=<hex>`, HMAC-SHA256 of `<t>.<raw body>` with the endpoint's secret, compared in constant time; a `t` more than 5 minutes away is refused. Check the **raw** body, before any JSON parsing. Each endpoint has its own secret. Answer 2xx at once and work afterwards; an event may come twice or out of order: drop an `id` already handled.

## Security of the example itself

This is a back office for **one developer on their own machine**, with no login. So that it stays harmless:

- it listens on `127.0.0.1` only (`HOST`), and its pages answer only on `APP_URL`'s host: through a tunnel or the local network, only the webhook receiver is reachable ([`src/guard.ts`](src/guard.ts));
- forms are accepted only from its own pages (`Origin` / `Sec-Fetch-Site`), so another website open in your browser cannot post to them.

- with `APP_PASSWORD` set, every page asks for it (HTTP Basic, any user name); the webhook receiver does not, its signature protects it.

A real platform puts its own login, roles and CSRF protection in front of these screens. Never expose this app without `APP_PASSWORD`, above all with a LIVE key.

### Running it on a demo server

A [`Dockerfile`](Dockerfile) is included. Behind an https reverse proxy (which must pass the `Host` header):

```bash
docker build -t tikala-demo .
docker run -d --name tikala-demo --restart unless-stopped -p 127.0.0.1:3320:3000 \
  --env-file demo.env -v tikala-demo-data:/data tikala-demo
```

with, in `demo.env`: the key, `APP_URL=https://demo.example.com`, `PUBLIC_URL=https://demo.example.com` and an `APP_PASSWORD`. The application's return address is then `https://demo.example.com/kori/connected` (a LIVE application needs https).

## Code map

```
src/
  server.ts               Express app: routes, form parser, static files
  guard.ts                pages local only, forms from our own pages only
  config.ts               environment (.env)
  store.ts                Tikala's own data: sellers, their shops' orders, pending Connect states, received events (data/db.json)
  kori/client.ts          the Kori Ads client: token, JSON, Idempotency-Key, RFC 9457 errors
  kori/call-recorder.ts   collects each page's calls for the "API calls" panel (secrets masked)
  kori/webhook-signature.ts
  routes/                 one file per screen
  views/                  HTML helpers and the page frame
test/                     signature check, webhook receiver, order reports (npm test)
scripts/check-connection.ts
```

```bash
npm test          # webhook signature, receiver, order reports, local-only guard, password
npm run typecheck
```

## Reference

- Integration guide: <https://koriads.com/en/developers/guide>
- API reference: <https://koriads.com/en/developers/docs> — OpenAPI: <https://api.koriads.com/v1/openapi.public.json>

---

## En bref (français)

Exemple d'intégration de l'API publique Kori Ads : **Tikala**, une plateforme de boutiques *fictive*, connecte le Facebook de ses vendeurs, envoie leurs photos, crée et publie leurs campagnes, suit les résultats, déclare les commandes et reçoit les webhooks. Chaque écran affiche en bas les appels faits à l'API.

1. Dans la console Kori Ads, créez une application **SANDBOX** (tous les droits, adresse de retour `http://localhost:3000/kori/connected`) et une clé.
2. `npm install`, `cp .env.example .env`, mettez `KORI_CLIENT_ID` et `KORI_CLIENT_SECRET`, puis `npm run check` et `npm start`.
3. Ouvrez <http://localhost:3000> et suivez les étapes de l'accueil.
4. Pour les webhooks : un tunnel https (`npx cloudflared tunnel --url http://127.0.0.1:3000`) dans `PUBLIC_URL`. Par le tunnel, seule l'adresse de réception des webhooks répond : l'appli n'a pas de connexion, ne l'exposez jamais telle quelle.
5. Les commandes (`POST /v1/order-events`) sont facultatives, mais sans elles Kori Ads ne sait pas lesquelles ont été livrées ou annulées : envoyez-les si vous voulez que les campagnes de vos vendeurs soient vraiment optimisées.
6. Passer en LIVE : une application LIVE et sa clé. Le code ne change pas.

## License

MIT — see [LICENSE](LICENSE).
