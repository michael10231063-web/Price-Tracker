# Pricewise

Pricewise is a private iPhone web app for watching store listings, comparing price history, and receiving a reminder when a listing reaches its target price.

## Cloudflare Pages app

The [live Pricewise app](https://pricewise-17j.pages.dev/) uses Google sign-in. Paste a product link in **Search**, check prices and timestamps in **Watchlist**, and manage price alerts under **Alerts**. In Listing details, **Replace link** starts tracking a new offer in the same currency while preserving the existing price history.

- [Cloudflare build, API entry point, and scheduled Worker](cloudflare/)
- [Web interface](sites/pricewise-device/src/)
- [Store integrations and watchlist API](sites/pricewise-tracker/)
- [Deployment configuration and required secrets](cloudflare/README.md)

Build the Cloudflare version with Node.js 24 or later:

```sh
npm ci --prefix sites/pricewise-device
npm ci --prefix sites/pricewise-tracker
node cloudflare/build.mjs
```

The build writes the Pages bundle and scheduled Worker to `cloudflare/dist/`. Use your own D1 database ID and configure secrets in Cloudflare before deploying. The live watchlist is stored in D1.

## Standalone edition

### Preview locally

Requires Node.js 24.

```bash
npm ci
npm run build
DEMO_MODE=1 npm start
```

Open `http://localhost:3000`. The demo uses its own SQLite database, sample price history, and simulated manual checks. Try searching for **Sony WH-1000XM5** in the U.S., Japan, Hong Kong, or mainland China. **Check price** in listing details runs a simulated check. Alerts created in the demo appear in the app.

### Run on an always-on HTTPS server

1. Point a domain to the server and allow inbound HTTP and HTTPS on ports 80 and 443.
2. Copy `.env.example` to `.env`. Set `DOMAIN`, a unique owner passphrase of at least 12 characters, and a valid `mailto:` contact for `VAPID_SUBJECT`.
3. Set a SerpApi key for Hong Kong, Japan, and the U.S. Set OneBound credentials with access to `item_search` and `item_get` for Taobao, JD.com, and Pinduoduo. Each provider can be enabled independently.
4. Run `docker compose up -d --build` on the server. Open the HTTPS site and sign in with the owner passphrase.
5. On iPhone, use Safari's Share menu to add Pricewise to the Home Screen. Open the installed app, sign in if prompted, and go to **Settings → Enable notifications**. Use **Send test notification** to verify delivery. Web Push requires iOS 16.4 or later.

The Compose app runs one service instance. The SQLite volume holds watches, observations, alerts, push subscriptions, and the VAPID key pair. Preserve that volume during updates and when migrating hosts. Use SQLite's backup API or take a copy with the app stopped. Keep the same HTTPS origin to preserve installed-app subscriptions.

### Prices and check frequency

- Scheduled checks run every 24 hours by default. Use `CHECK_INTERVAL_HOURS` to change the interval and **Check price** to refresh a listing once it is due for a manual check.
- Requests for search and checks share the provider budgets. Configure each monthly cap to match your plan. Google Shopping checks can use two requests per listing, and mainland China searches fan out across three stores.
- Google Shopping coverage changes by market and query. If the original store offer disappears or its identity changes, Pricewise retains the last confirmed price and marks it unavailable. A mainland listing that exposes an aggregate across multiple variants can be charted at the listing level. Alerts require a verified single offer.
- HKD estimates use dated Frankfurter rates. Targets and observations use the listing currency. Prices represent displayed item prices before shipping, duties, and checkout adjustments. When a retailer provides a reference price or a discount percentage, each observation keeps it with the sale price. Move the slider in listing history to see the discount for a particular check. Earlier observations preserve the data available when they were recorded.

Run `npm test` for the automated tests. A live smoke test requires valid provider credentials. Push delivery requires an HTTPS deployment and a Home Screen installation for the iPhone test.

### Track a link

Paste the product page URL in **Watchlist** and tap **Track link**. Pricewise reads the listing's price, saves it, and checks the same listing on the normal schedule. Set a target in the listing details if you want an alert.

Direct tracking reads public product-price data. Verified examples include Best Buy, Fortress, Yodobashi, and Rakuten. Some stores require a location, account, or variant selection and may withhold a verifiable price. When SerpApi is configured, the app can match other retailer URLs through Google Shopping. For Amazon Japan and U.S. links that the store refuses or fails to serve, Pricewise looks up the exact Amazon product ID using SerpApi's Amazon Product API. This watches the featured new offer when available. Otherwise, it follows one marketplace seller and retains that seller on later checks. For Amazon Japan, the feed uses a Tokyo delivery ZIP code to keep the price checks consistent. Amazon lookups use the same monthly SerpApi request budget. Taobao, JD.com, and Pinduoduo link tracking uses OneBound credentials. If a short share link fails, open it in your browser and copy the full product URL.

#### When Amazon returns an error page

Get a private key from the [SerpApi dashboard](https://serpapi.com/dashboard). Set `SERPAPI_KEY` in your server's `.env` file and recreate the container with `docker compose up -d --build`. Keep the key on the server. Then paste the same Amazon share link again. The exact Amazon listing must have an available price in the feed before Pricewise starts tracking it.
