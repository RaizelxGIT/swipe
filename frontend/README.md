# Swipe web (React)

The website: discovery, event pages, checkout, tickets and refunds, the organiser dashboard, tiers/KYC/payouts, the admin console and the installable PWA. It only talks to the API over HTTP.

```
npm install
npm run dev        # http://localhost:5173, forwards /api, /img and /e to the API on :3000
npm run build      # production files in dist/
```

## How it is organised

```
index.html              entry (Vite)
public/                 copied as-is: manifest, service worker, icons
src/main.jsx            providers + mount
src/App.jsx             route table (first match wins; guards for /host and /admin)
src/router.jsx          ~100-line History API router (Router, Routes, Link, useParams, useSearchParams)
src/api.js              fetch wrapper (x-swipe header, cookies, 401 handling) and VITE_API_URL
src/session.jsx         signed-in user + public config (categories, cities, tiers)
src/toast.jsx, hooks.js, install.js
src/components/         Layout (header, install banner), shared UI (cards, charts, share buttons)
src/pages/              Discover, EventPage, PayReturn, Tickets, Auth
src/pages/host/         Overview, EventDash (+tabs, scanner, cancel), EventForm, Account, Money
src/pages/admin/        Admin (identity reviews, payouts, organisers, refund issues)
```

## Talking to the API

Leave `VITE_API_URL` empty (the default). In development Vite proxies `/api`, `/img` and `/e` to the API (`VITE_DEV_API`, default `http://localhost:3000`), so the browser sees one origin and sign-in cookies just work. In production put the API behind the same domain (see the root README and `deploy/`).

Set `VITE_API_URL=https://api.example.com` only if the site and API must live on different domains; the API then needs `CORS_ORIGINS` and `COOKIE_SAMESITE=none`.

## PWA

`public/manifest.webmanifest` and `public/sw.js` make the site installable. The service worker caches the app shell and the tickets you open, so a QR code still shows with no signal. Built file names carry a content hash, so updates arrive on the next load. The install banner (`src/install.js`) appears after a few seconds, or right after a purchase, and shows "Add to Home Screen" steps on iPhones.
