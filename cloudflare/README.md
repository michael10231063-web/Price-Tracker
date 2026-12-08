# Pricewise on Cloudflare

Cloudflare Pages serves the iPhone web app and its API at the same address. The Pages Function and scheduled Worker share a D1 database. The Worker runs hourly and checks listings when their daily check is due.

## Deployment

1. Authenticate Wrangler in the target Cloudflare account and create a Pages project and a D1 database. Fill in both Wrangler configs with the same production D1 database name and ID.
2. Apply the SQL schemas in `sites/pricewise-tracker/drizzle` and `sites/pricewise-device/drizzle`. Import the complete watchlist state and usage rows before starting the scheduled Worker.
3. Create a Google OAuth **Web application** client. Add `https://pricewise-17j.pages.dev/api/auth/google/callback` as an authorized redirect URI. If the Google consent screen is in Testing, add the owner's Google account as a test user. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_ALLOWED_EMAIL`, and a random `GOOGLE_SESSION_KEY` of at least 32 characters in the Pages production environment before deploying the build. `GOOGLE_SITE_ORIGIN` in `wrangler.jsonc` must match the public origin.
4. Keep `TICKET_KEY` as a Pages secret. Configure `SERPAPI_KEY` on Pages and the scheduled Worker if Google Shopping search is enabled. Carry over the provider budget settings where applicable.
5. Run `node cloudflare/build.mjs` from the workspace root. From this directory, run `npx wrangler pages deploy dist/pages --project-name pricewise` and `npx wrangler deploy --config wrangler.cron.jsonc`.
6. Verify the owner's Google sign-in, watchlist, observations, and alerts on Pages. Confirm a scheduled check on Cloudflare before retiring the previous deployment.
