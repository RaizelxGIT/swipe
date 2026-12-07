# Swipe

Event discovery, ticketing and organising for Nigeria. Organisers host events with several ticket types; guests search by place, date and category, pay with Paystack, get a QR ticket, can refund within the organiser's window, and are invited to bring friends. Organisers grow through five tiers (identity check, then successful events) that unlock bigger events and faster payouts.

```
backend/    Node API (no framework): auth, events, orders, refunds, tiers, KYC, payouts, admin. MongoDB.
frontend/   React website + installable PWA (Vite)
deploy/     example proxy configs (Vercel, nginx)
```

The two halves only share an HTTP contract (`/api/*`, plus `/img/*` and `/e/*`). You can run, test and deploy them separately.

## Run it locally

```
npm run install:all

# terminal 1: API with demo data in memory (no MongoDB needed)
npm run demo                  # http://localhost:3000

# terminal 2: website
npm run dev:web               # http://localhost:5173  <- open this
```

Demo logins (password `swipe-demo-2026`): `demo@swipe.test` (organiser, Tier 2), `starter@swipe.test` (Tier 1, identity check waiting), `admin@swipe.test` (platform admin).

For a real database copy `backend/.env.example` to `backend/.env`, fill in `MONGODB_URI`, `DATA_KEY`, `PAYSTACK_SECRET_KEY` (use a `sk_test_` key) and run `npm run dev:api` instead of `npm run demo`. Set `GOOGLE_CLIENT_ID` to enable Google sign-in (add `http://localhost:5173` under Authorized JavaScript origins).

## Deploying: pick one shape

**A. One service (simplest).** The API also serves the built website.
```
npm run install:all && npm run build
FRONTEND_DIST=../frontend/dist NODE_ENV=production APP_URL=https://swipe.example.com TRUST_PROXY=1 npm start
```
On Render/Railway: build command `npm run install:all && npm run build`, start command `npm start`, plus the env vars from `backend/.env.example`.

**B. Website on a static host, API elsewhere, one public domain (recommended for split hosting).** Host `frontend/dist` on Vercel/Netlify/Cloudflare Pages and let the host forward `/api/*`, `/img/*` and `/e/*` to the API (`deploy/vercel.json`, `deploy/nginx.conf`). The browser sees a single origin, so cookies work everywhere, including Safari and the iPhone app. Set `APP_URL` to the website address and `TRUST_PROXY=2` when two proxies are in front of the API.

**C. Different domains, no proxy.** Set `VITE_API_URL` at build time, and on the API set `CORS_ORIGINS`, `APP_URL` and `COOKIE_SAMESITE=none` (HTTPS only). Works in Chrome and Firefox, but Safari and some privacy browsers block third-party cookies, which breaks sign-in there. Use A or B if you can.

Always: `NODE_ENV=production`, `DATA_KEY`, a `sk_live_` Paystack key, and a Paystack webhook pointing at `https://YOUR-API/api/webhooks/paystack` (the address of the API, not the website).

## Environment variables

| Where | Name | Purpose |
|---|---|---|
| backend | `MONGODB_URI`, `MONGODB_DB` | database |
| backend | `APP_URL` | public address of the website (Paystack return page, share links, CORS) |
| backend | `CORS_ORIGINS` | extra website origins allowed to call the API |
| backend | `COOKIE_SAMESITE` | `lax` (default) or `none` for cross-domain setups |
| backend | `FRONTEND_DIST` | serve the built website from the API (shape A) |
| backend | `TRUST_PROXY` | number of reverse proxies in front of the API |
| backend | `DATA_KEY` | 32-byte hex key that encrypts ID and bank numbers (required in production) |
| backend | `PAYSTACK_SECRET_KEY`, `GOOGLE_CLIENT_ID`, `ADMIN_EMAILS` | integrations |
| frontend | `VITE_API_URL` | API address, only for shape C |
| frontend | `VITE_DEV_API` | where `npm run dev` forwards API calls (default `http://localhost:3000`) |

## Tests

`npm test` runs 33 backend tests (auth, CSRF/CORS, checkout, refunds, cancellation, tiers, KYC, payouts, admin, hosting the built site). See `backend/README.md` for what the API guarantees and the security measures.
