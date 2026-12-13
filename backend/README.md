# Swipe API

Plain Node (no web framework), MongoDB, Paystack. Only two npm dependencies: `mongodb` and `qrcode`.

```
npm install
npm run demo        # in-memory database with demo data, http://localhost:3000
npm run dev         # same as demo; use `npm start` with a real MONGODB_URI
npm test            # 87 tests
npm run make-admin -- you@example.com
```

See `.env.example` for every setting. Run the website from `../frontend` (or set `FRONTEND_DIST` to let this server host the built site).

## What lives here

```
server.js           start-up and config
lib/http.js         router, body limits, CORS, static hosting with SPA fallback
lib/security.js     passwords (scrypt), CSRF, rate limits, headers, cookies
lib/core.js         sessions, stock holds, order fulfilment
lib/refunds.js      buyer refunds, event cancellation, Paystack refund updates
lib/tiers.js        organiser tiers and how people move up (edit the numbers here)
lib/ledger.js       earnings, release rules by tier, balance
lib/fees.js         Paystack fee estimate, fee passing, refund maths
lib/mailer.js       Resend client (no SDK); lib/mailTemplates.js, lib/notify.js: what gets emailed
lib/otp.js          6-digit email codes; lib/broadcast.js: admin announcements
lib/platform.js      Swipe's own fee: earned, on the way, claimed (admin Revenue tab)
lib/finance.js       balance, debt, and paying the debt through the gateways
lib/dates.js        how far ahead events may be scheduled, per tier
lib/vault.js        AES-256-GCM for ID and bank numbers
routes/             auth, public (discovery, images, share links), orders (checkout, tickets, webhook), host, account, admin
test/               unit + end-to-end tests with an in-memory database and fake Paystack/Google
```

## The rules it enforces

- **Checkout:** tickets are held for 20 minutes while a buyer pays. They are issued only after Paystack confirms `success` for the exact amount in NGN (on return and via the signed webhook). A payment that lands after sell-out or cancellation is refunded or flagged.
- **Refunds:** the organiser picks the policy: none, until the event starts, until it ends, or a custom time (any tier). A buyer who cancels gets the ticket price back, not the processing fee they paid. If the organiser cancels, every buyer gets the ticket price and the processing fee back and the organiser carries the fee (shown as a warning first).
- **Tiers:** Starter (50 tickets per event, ₦4,000 max, events up to 60 days ahead, paid after the event) up to Elite. Tier 2 needs an approved identity check; tiers 3-5 are earned from successful events and their size. Tier limits are enforced on create, edit and publish.
- **Money:** a ledger records sales (net of fees) and refunds per event; the tier decides when earnings are released. Payout requests are sent by an admin and marked paid with a transfer reference.

## Security

Passwords hashed with scrypt; session tokens stored hashed in `HttpOnly` cookies (`__Host-` and `Secure` on HTTPS); login throttling per IP and per account; CSRF defence (origin allowlist plus a custom header); explicit CORS allowlist; strict input validation (objects rejected, regexes escaped); ownership checks on every organiser route; ID numbers and bank numbers encrypted at rest; ID photos served only to admins; image uploads checked by real file type; HMAC-verified webhooks; security headers; request size and time limits. Google sign-in verifies audience, issuer, expiry and verified email, and cannot take over a pre-registered password account.

## Known limits

Announcement sends run in the API process: a restart in the middle of one leaves it marked "interrupted" in Admin > Email users. Rate limits are in memory, so use one API instance or move them to Redis. Payout transfers are sent by an admin, not automated.
