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
| backend | `INTERSWITCH_MERCHANT_CODE`, `INTERSWITCH_PAY_ITEM_ID`, `INTERSWITCH_MODE` (`TEST`/`LIVE`) | Interswitch checkout. Both gateways set = buyers choose; one set = just that one |
| backend | `INTERSWITCH_WEBHOOK_SECRET` | verifies Interswitch webhooks (recommended) |
| backend | `INTERSWITCH_CLIENT_ID`, `INTERSWITCH_CLIENT_SECRET`, `INTERSWITCH_REFUND_URL` | optional: automatic Interswitch refunds (otherwise an admin sends them, see below) |
| backend | `INTERSWITCH_FEE_PERCENT`, `INTERSWITCH_FEE_FLAT_NGN`, `INTERSWITCH_FEE_CAP_NGN` | fee estimate for Interswitch (it doesn't report its fee) |
| backend | `API_URL` | only if the website and API are on different domains: the API's public address |
| frontend | `VITE_API_URL` | API address, only for shape C |
| frontend | `VITE_DEV_API` | where `npm run dev` forwards API calls (default `http://localhost:3000`) |

## Payments: Paystack and Interswitch

Buyers pick the gateway at checkout (the choice is remembered on their phone). A gateway only appears if it is configured, so you can run with either one or both.

| | Paystack | Interswitch (Web Checkout, redirect flow) |
|---|---|---|
| Checkout | we send the browser to Paystack's page | the browser POSTs a form to Interswitch's page (the CSP `form-action` allows its two checkout hosts) |
| Coming back | `/pay/return` on the website | Interswitch POSTs the buyer to `POST /api/pay/interswitch/return` on the **API**, which confirms and redirects to `/pay/return` |
| Confirmation | Paystack `verify` API + signed webhook | Interswitch **requery** API (`gettransaction.json`) + signed webhook (`POST /api/webhooks/interswitch`) |
| Refunds | automatic via Paystack | automatic only if `INTERSWITCH_CLIENT_ID`, `_CLIENT_SECRET` and `_REFUND_URL` are set; otherwise queued in **Admin > Refund issues** for someone to send from Quickteller Business, then "Mark sent" |

What was **not** tested against the real Interswitch sandbox (it needs your merchant credentials and network access): the live requery response, the webhook payload, and the refund and token calls. They follow Interswitch's published docs and are covered by tests against a fake Interswitch. Run one sandbox payment end to end before going live. Things to check:

- Interswitch's sandbox/test card flow completes and the buyer lands on a ticket.
- Set the webhook in Quickteller Business to `https://YOUR-API/api/webhooks/interswitch` and copy its secret into `INTERSWITCH_WEBHOOK_SECRET`.
- Token URL and live refund URL are configurable because Interswitch's docs show different hosts in different places (`INTERSWITCH_TOKEN_URL`, `INTERSWITCH_REFUND_URL`).
- Interswitch doesn't report its fee. Your balance uses an estimate (default 1.5% capped at ₦2,000); set `INTERSWITCH_FEE_*` to match your agreement.
- Split deployments (shape C): the Vercel CSP in `deploy/vercel.json` already allows posting to Interswitch; also set `API_URL`.
- Bank-account name checks for payouts still use Paystack's API, so keep `PAYSTACK_SECRET_KEY` set if you pay organisers out.

## Selfie check (identity verification)

The KYC form has a **Selfie check**. The person opens the camera, centres their face, and does three actions the server picked at random (turn left, turn right, blink, open mouth; never the same sequence twice in a row), then holds still while the selfie is taken. It runs on the phone (a small face-landmark model, self-hosted in `frontend/public/face-models`, loaded only when the camera opens) and is submitted with the form.

What the server enforces: the challenge was issued to that user, is unused and unexpired (15 min), the actions arrive in the issued order with plausible timing, and every photo is a real image. One small evidence photo per action is stored with the selfie, and **admins see them next to the ID photo** in Admin > Identity reviews.

Be clear about what this is: the liveness decision is made in the user's browser, so a determined attacker who writes their own requests can bypass it. It stops casual fraud (holding up a photo, replaying an old submission, uploading someone else's selfie file) and gives your reviewers evidence to look at. It does not match the face to the ID automatically. If you need that, add a provider such as Smile ID, Dojah or YouVerify and call it from the KYC route.

Needs HTTPS (or localhost) and a front camera. Tested in headless Chromium with a fake camera; please try it on a real iPhone (Safari) and a mid-range Android (Chrome) before launch, in dim and bright light.

## Mobile app feel

The site is mobile-first: bottom tab bar, search with filters in a sheet, a date-grouped infinite feed that remembers your place when you come back from an event, a full-screen event page with a sticky "Get tickets" bar and a checkout sheet, a ticket wallet with "Add to calendar" and directions. Fonts are self-hosted (no Google Fonts requests). The logo is traced to SVG from your artwork (`frontend/src/components/logoPaths.js`, `frontend/public/logo*.svg`, icons in `frontend/public/icons`).

## Tests

`npm test` runs 48 backend tests (auth, CSRF/CORS, checkout with both gateways, refunds, cancellation, tiers, KYC and the selfie check, payouts, admin, hosting the built site) and 13 frontend tests for the selfie-check decision logic, using a synthetic face (turns, blinks, mouth, held-up photos, jitter). See `backend/README.md` for what the API guarantees and the security measures.
