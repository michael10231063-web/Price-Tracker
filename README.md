# Pricewise

Pricewise is a private iPhone web app for watching store listings, comparing price history, and receiving a reminder when a listing reaches its target price.

## Cloudflare Pages app

The [live Pricewise app](https://pricewise-17j.pages.dev/) uses Google sign-in. Paste a product link in **Search**, check prices and timestamps in **Watchlist**, and manage price alerts under **Alerts**. In Listing details, **Replace link** starts tracking a new offer in the same currency while preserving the existing price history.

- [Cloudflare build, API entry point, and scheduled Worker](cloudflare/)
- [Web interface](src/)
- [Store integrations](server/)
- [Deployment configuration and required secrets](cloudflare/README.md)

Build the Cloudflare version with Node.js 24 or later:

```sh
npm ci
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

Open `http://localhost:3000`. The demo uses its own SQLite database, sample price history, and simulated manual checks. Try searching for **Sony WH-1000XM5** in the U.S., Japan, Hong Kong, or mainland China.

### Run on an always-on HTTPS server

1. Point a domain to the server and allow inbound HTTP and HTTPS on ports 80 and 443.
2. Copy `.env.example` to `.env`. Set `DOMAIN`, a unique owner passphrase of at least 12 characters, and a valid `mailto:` contact for `VAPID_SUBJECT`.
3. Set a SerpApi key for Hong Kong, Japan, and the U.S. Set OneBound credentials with access to `item_search` and `item_get` for Taobao, JD.com, and Pinduoduo.
4. Run `docker compose up -d --build` on the server. Open the HTTPS site and sign in with the owner passphrase.
5. On iPhone, use Safari's Share menu to add Pricewise to the Home Screen, then go to **Settings → Enable notifications** (Web Push requires iOS 16.4+).

Run `npm test` for automated tests.
