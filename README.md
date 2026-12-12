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
| backend | `RESEND_API_KEY`, `MAIL_FROM`, `MAIL_REPLY_TO` | email through Resend (see **Email** below) |
| backend | `SEND_TICKET_EMAILS`, `SEND_BUYER_ALERTS` | `1` (default) or `0`. Turn the email after every ticket purchase (or refund/cancellation notices to buyers) off, e.g. on Resend's free plan |
| backend | `PAYSTACK_PASS_FEES` | `1` when "Pass fees to customers" is on in the Paystack dashboard, so checkout shows the fee up front |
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

## Email (Resend)

Set `RESEND_API_KEY` and `MAIL_FROM` (an address on a domain you verified in Resend). Without them nothing is sent, and in development the one-time codes are printed in the API console.

| Email | When |
|---|---|
| Tickets | right after a purchase (paid or free): QR code per ticket, receipt, refund deadline |
| One-time codes | confirm your email after signing up; reset a forgotten password (`/forgot`). 6 digits, 10 minutes, 5 tries |
| Alerts | password changed, refund started, event cancelled (with the buyer's total refund), identity check decision, tier change, payout sent or declined |
| Announcements | **Admin > Email users**: write once with `{{first_name}}`, `{{tier}}`, `{{tickets_per_event}}`, `{{live_events}}` and more, pick an audience (everyone, organisers, buyers, by tier), preview, send yourself a test, then send. Sent in batches of 100. Every announcement has an unsubscribe link; "service notice" ignores unsubscribes |

**Resend free plan?** It only allows about 100 emails a day, so one busy event can use it all. Set `SEND_TICKET_EMAILS=0` and buyers still get their ticket on screen, in My tickets (any device when logged in) and at their ticket link, and can save it as a picture. `SEND_BUYER_ALERTS=0` also stops refund receipts and cancellation notices to buyers. Verification codes, password resets and organiser money alerts always go out.

Email never blocks a purchase or refund: failures are logged and the ticket is still issued (it is also always available in the app and at its link).

## Paying the processing fee: Paystack fee passing

Paystack's own switch does this: **Dashboard > Settings > Preferences > Transaction fees > "Pass fees to customers"**. There is no API flag for it, so turn it on there and set `PAYSTACK_PASS_FEES=1` here. Paystack then charges ticket price + its fee, and the organiser receives the exact ticket price. The code accepts the larger charge when Paystack's `requested_amount` equals the order price (an underpayment is still refused) and records the fee the customer paid.

- **Buyer cancels:** gets the ticket price back. The processing fee they paid is not refunded.
- **Organiser cancels the event:** every buyer gets the ticket price **and** the processing fee back, and the organiser carries the fee.
- With the switch off (and for Interswitch) nothing is added at checkout and the older rule applies: the buyer's refund is reduced by the non-refundable fee share.

## Cancelling an event, and the debt it can leave

1. The organiser sees a preview (tickets, what buyers get back, what the fees cost them) and must confirm.
2. The event is cancelled at once (nobody can buy, edit or scan in), open checkouts are released, and every ticket is refunded in the background, retried every minute until the gateway accepts it. Buyers get the ticket price **and** the processing fee they paid. The organiser gets a summary email; each buyer gets one notice.
3. The gateway never returns its fee, so the fees are charged to the organiser. Money from their other events is netted against it first. What is left is a **debt**: it blocks publishing new events and withdrawals.
4. The organiser pays it from **Money** in the dashboard through Paystack or Interswitch (whole debt or part). The charge includes the gateway's fee so the full amount reaches Swipe; only what actually reaches Swipe reduces the debt. Payments are confirmed by the gateway (return page, webhook), never by what the browser says.
5. Rules that protect Swipe: an event can't be cancelled once guests have been checked in; tickets of a cancelled event are refused at the door even before their refund lands; admins see cancelled events whose refunds are stuck.

## Security notes

Everything the browser sends is validated server-side; amounts are always computed on the server. On top of that: CSRF header + origin checks, strict CSP, HSTS, per-IP and per-account rate limits (plus a ceiling of 120 changes a minute per signed-in account), scrypt passwords, hashed session tokens (10 devices per account, all ended on password reset), AES-256-GCM for ID and bank details, signed webhooks with amount re-verified against the gateway, idempotent ledger entries, request bodies are checked for database operators (`$ne`), dotted keys and prototype pollution, slow/oversized requests are cut off, and the server logs rather than crashes on a forgotten promise. In production the server refuses to start without `APP_URL` (https) and a valid `DATA_KEY`. Remaining manual steps: set `TRUST_PROXY` for your host, keep `PAYSTACK_SECRET_KEY` and `DATA_KEY` out of git, turn on MongoDB backups, and keep the Paystack balance topped up so cancellation refunds can go out.

## Event rules by tier

| Tier | Refund deadline the organiser may pick | Event can start up to |
|---|---|---|
| 1 Starter | 24 hours to 7 days before | 60 days ahead |
| 2 Verified | 24 hours to 14 days | 6 months |
| 3 Established | 24 hours to 30 days | 8 months |
| 4 Pro, 5 Elite | 24 hours to 60 days | 12 months |

Organisers type their own deadline (hours or days). The form checks the date and the deadline as they type, and the API enforces the same rules (`GET /api/host/event-limits` feeds the form). Past dates are refused; an existing event's date is only re-checked when it is changed. Numbers live in `backend/lib/tiers.js`.

## Tickets on every device

Orders placed while logged in are linked to the account, and `My tickets` loads them from the server on any device (`GET /api/tickets/mine`). Tickets bought as a guest with the account's email show up once that email is confirmed with a code (an unconfirmed address could be typed by anyone). Codes saved on a device are attached to the account when the owner opens My tickets.

## Selfie check (identity verification)

The KYC form has a **Selfie check**. The person opens the camera, centres their face, and does three actions the server picked at random (turn left, turn right, blink, open mouth; never the same sequence twice in a row), then holds still while the selfie is taken. It runs on the phone (a small face-landmark model, self-hosted in `frontend/public/face-models`, loaded only when the camera opens) and is submitted with the form.

What the server enforces: the challenge was issued to that user, is unused and unexpired (15 min), the actions arrive in the issued order with plausible timing, and every photo is a real image. One small evidence photo per action is stored with the selfie, and **admins see them next to the ID photo** in Admin > Identity reviews.

Be clear about what this is: the liveness decision is made in the user's browser, so a determined attacker who writes their own requests can bypass it. It stops casual fraud (holding up a photo, replaying an old submission, uploading someone else's selfie file) and gives your reviewers evidence to look at. It does not match the face to the ID automatically. If you need that, add a provider such as Smile ID, Dojah or YouVerify and call it from the KYC route.

Needs HTTPS (or localhost) and a front camera. Tested in headless Chromium with a fake camera; please try it on a real iPhone (Safari) and a mid-range Android (Chrome) before launch, in dim and bright light.

## Mobile app feel

The site is mobile-first: bottom tab bar, search with filters in a sheet, a date-grouped infinite feed that remembers your place when you come back from an event, a full-screen event page with a sticky "Get tickets" bar and a checkout sheet, a ticket wallet with "Add to calendar" and directions. Fonts are self-hosted (no Google Fonts requests). The logo is traced to SVG from your artwork (`frontend/src/components/logoPaths.js`, `frontend/public/logo*.svg`, icons in `frontend/public/icons`).

## Tests

`npm test` runs 79 backend tests (auth, CSRF/CORS, checkout with both gateways, refunds, cancellation, tiers, KYC and the selfie check, payouts, admin, hosting the built site) and 13 frontend tests for the selfie-check decision logic, using a synthetic face (turns, blinks, mouth, held-up photos, jitter). See `backend/README.md` for what the API guarantees and the security measures.
