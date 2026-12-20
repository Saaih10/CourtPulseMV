# Architecture

CourtPulse MV runs in two ways from one UI. **The real stack** is the architecture the proposal describes and is documented first. The in-browser demo (a static build with the backend inside the page) is described after it.

## The real stack

```
Browser (React) ──/api──▶ nginx or Vite proxy ──▶ Fastify API ──▶ PostgreSQL + PostGIS
        ▲                                            │  │   ├──▶ Redis (locks, holds, pub/sub, rate limits, cache)
        └──── Server-Sent Events ◀── Redis pub/sub ◀─┘  │   └──▶ BullMQ worker (hold expiry, reminders, no-show sweep)
                                                        └──▶ Python FastAPI (forecast, recommend)  ── timeout/fallback ──▶ rule-based in the API
```

| Concern | How it is solved | File |
| --- | --- | --- |
| No double bookings | `EXCLUDE USING gist (court_id WITH =, during WITH &&) WHERE status IN ('HELD','CONFIRMED','CHECKED_IN')` on a generated `tstzrange(start_at, end_at, '[)')` column. The API inserts and lets the database decide; a refused row becomes a 409 | `migrations/001_init.sql`, `domain/bookings.ts` |
| 6-booking cap under concurrency | Per-player advisory lock inside the booking transaction | `domain/bookings.ts` |
| Idempotent retries | `Idempotency-Key`: Redis lock plus a stored response; same key and body replays, same key and different body is 422 | `idempotency.ts` |
| Waitlist | Priority score; the offer is a `HELD` booking row (so the same constraint prevents offering a slot twice), a Redis TTL key, and a BullMQ delayed job that fires on expiry and cascades | `domain/waitlist.ts`, `queue.ts`, `worker.ts` |
| Live updates | `redis.publish` from any process or the worker; every API process forwards to its open SSE streams, and private events only to that user | `events.ts` |
| Audit | One SHA-256 hash chain per court in an append-only table; a per-chain advisory lock stops forks; a trigger refuses edits | `audit.ts`, migration |
| QR passes | HMAC-SHA256 with a server secret, 2-minute life, single use via a primary key on the pass id | `qr.ts`, `routes/admin.ts` |
| Auth | Argon2id; JWT in an HttpOnly cookie; the account is re-loaded on every request so disabling takes effect at once; lock-out after 5 failures | `auth.ts` |
| Notifications | Rows in `notifications`; Resend sends real email when configured; reminders are BullMQ delayed jobs | `notify.ts` |
| Analytics | Python service (statsmodels, scikit-learn). The API calls it with a timeout and answers from its own rules or TypeScript forecast if it is slow or down | `services/analytics`, `domain/forecast.ts`, `domain/recommend.ts` |
| Forecast cache | Redis, ten minutes; Re-run refreshes | `routes/admin.ts` |

Run it: see the README. Tests: `pnpm api:test` (real PostgreSQL and Redis), `docker compose run --rm analytics pytest -q`, `tests/k6/booking-race.js`.

---

# The in-browser demo
# How the demo is built

CourtPulse MV ships as one static web app. There is no server: a sample-data backend runs inside the page.

```
Browser
├── React UI (screens, shell, demo bar, guided tour)
│     └── fetch('/api/…') and new EventSource('/api/stream/…')
└── lib/demo/    ← intercepts both and answers from in-memory sample data
```

## Build

- **Vite** bundles everything into `apps/web/dist/index.html` with `vite-plugin-singlefile`: scripts, styles, fonts and map images are inlined, so the file runs from any host or a sandboxed frame.
- **Routing** is in memory (`lib/router.ts`) and mirrored to a plain `#hash` (`#bookings`, `#waitlists`, `#admin`, `#checkin`, `#settings`) so pages can be linked and the back button works.
- **Storage:** the whole demo state (bookings, waitlists, audit log, accounts, preferences, outbox, catalogue) is saved to the browser's IndexedDB a moment after each change (`lib/demo/snapshot.ts` and `persist.ts`) and restored on the next load, but only if it was saved earlier on the same local day and within 12 hours, because the sample data is built around "now". Pressing Reset or opening the app on a new day regenerates it. Light preferences (rail collapsed, waitlist preferences) use `localStorage` when the browser allows it and fall back to memory.

## The in-browser backend (`lib/demo/`)

`installDemo()` in `index.ts` patches `fetch` and `EventSource`. Modules: `core` (time, hashing, rng), `catalog` (facilities, courts, demand), `state` (shared state, audit chain, errors), `events`, `views`, `bookings` (one create path for online, walk-in and simulator), `waitlist`, `timeline`, `scenario` (busy Friday), `analytics`, `forecast`, `pricing`, `qr`, `seed` and `routes`. The rules in `forecast`, `pricing` and `waitlist` are pure functions covered by Vitest (`pnpm test`).

Slots sit on a fixed hourly grid from 07:00, so on Fridays the 11:30–13:30 prayer closure removes 11:00, 12:00 and 13:00 and the first slot afterwards is 14:00.

| Area | Behaviour |
| --- | --- |
| Accounts | Three sample accounts (player, facility admin for two facilities, super admin). The role picker signs in with one click; admin endpoints check role and facility scope |
| Catalogue | 7 facilities, 20 courts, opening hours, base rates in MVR, Friday 11:30–13:30 closure |
| Bookings | Generated per court and day from a seeded random generator and a demand curve (busy evenings, quiet mornings, weekend days); a booking for the player sits inside its check-in window at load so the scanner works at any hour |
| Overlap rule | Half-open `[start, end)` intervals; an overlapping booking returns 409 `SLOT_CONFLICT`; at most 6 upcoming bookings per player; bookings more than 14 days ahead return 400 `BEYOND_HORIZON` |
| Idempotency | `POST /api/bookings`, `/bookings/:id/cancel`, `/waitlist/:id/claim` and `/admin/walk-in` honour an `Idempotency-Key` header, scoped to session and path. The same key and body replays the first success (`idempotent-replay: true`); the same key with a different body returns 422 `IDEMPOTENCY_KEY_REUSED`. Failures are not stored |
| Live updates | A fake `EventSource` relays `availability` and `user` events to every open view |
| Waitlist | Priority score = wait (0–40) + reliability (0–35) − no-show penalty (0–25) + affinity (0–25); freed slots are offered on a 15-minute hold and cascade on decline or expiry. If you join as #1, the holder cancels after about 7 seconds |
| QR passes | `cp1.<payload>.<signature>` tokens, 2-minute lifetime, single use (`jti` replay check), ±15-minute check-in window, facility scope |
| Audit log | Append-only, one SHA-256 hash chain per court over canonical JSON (keys sorted at every depth); Verify now re-hashes every chain and lists any broken entry ids |
| Check-in | Scan or paste a `cp1` pass, or type the booking reference (case-insensitive); both share one code path and the audit entry records `via: qr` or `reference`. Rejections are EXPIRED, REPLAYED, WRONG_FACILITY, OUTSIDE_WINDOW, MALFORMED and BAD_SIGNATURE, each with its own icon, border and label. If the camera is blocked the page falls back to paste and reference |
| Analytics | KPIs (occupancy, bookings today, blocked overlaps with double-booking rate, no-shows), day × hour heat map with per-court drill-down |
| Forecast | Two models (lag blend, seasonal naive); the one with the lower MAE over a 4-fold rolling-origin backtest is used, and the backtest is shown in the admin hub; MAE, RMSE, MAPE and 80% intervals |
| Pricing | Utilisation per 2-hour band over 8 weeks; ≥ 85% suggests up to +20%, ≤ 35% up to −20%; elasticity −0.6 / −1.4; approval creates a rate rule (`id`, `approvedAt`); the narrowest matching window wins, ties go to the latest approval; a booking snapshots its price and the audit payload records `rate_snapshot_mvr`, `rate_rules` and `base_rate_mvr`. Approvals apply to new bookings only |

## Accounts, notifications, preferences and reports

| Area | Behaviour |
| --- | --- |
| Accounts | `POST /api/auth/register` validates name, email and password, stores a salted SHA-256 hash in `S.creds` (never the password), and signs the player in. `POST /api/auth/login` needs the password for created accounts; the built-in sample accounts also sign in with no password. Wrong password and unknown email return the same 401. Five failures lock the email for five minutes (429) |
| Notifications | `notify()` in `state.ts` queues an email, and an SMS for urgent events, when a booking is confirmed or cancelled, a waitlist slot is offered, or a hold expires. A booking also queues a reminder marked *scheduled* for one hour before the start. Read with `GET /api/notifications`. A real system would hand these to a mail and SMS gateway |
| No-shows | `sweepNoShows()` (`noshow.ts`) turns a confirmed booking into `NO_SHOW` once 15 minutes have passed since its start without a check-in (the same window the scanner enforces). It writes a `STATUS_NO_SHOW` audit entry by the system worker, adds to the player's no-show count (sample players, or accounts through `S.stats`), queues a notification and emits a live event. Demo fixtures (ids starting `b-demo`) are skipped so the sample QR pass keeps working. A check-in adds one completed session. It is a scheduled job in a real deployment; the demo calls it before each request and every 30 seconds |
| Preferences | `PUT /api/preferences` (sport, time of day, budget) is validated and added to the recommendation score with matching reasons |
| Report | `GET /api/admin/bookings.csv` is scoped to the admin's facilities and a date range, neutralises formula characters, and writes a `REPORT_EXPORTED` audit entry |
| Backfill | `/api/admin/kpis` returns `backfill`: cancelled slots in 30 days, waitlist offers, and cancelled slots that were booked again |

## Evidence and tests

`lib/demo/__tests__/` holds the Vitest suites: `api`, `rules`, `hardening`, `catalog` (the rules), `security` (access control, authentication, input validation, QR integrity, tamper evidence), `features` (report, outbox, accounts, preferences, backfill) and `evidence` (concurrency and latency). `pnpm evidence` runs the last one; set `EVIDENCE_WRITE=1` to refresh `docs/evidence/RESULTS.md`. The backend is in-process, so these show the rules hold under a burst of requests, not that a database does.

## Demo-only helpers

- **Guided tour** (`components/demo-guide.tsx`): five steps per role, ticked by real actions reported from the backend.
- **Reset**: regenerates all sample data and clears tour progress.
- **Use a sample pass**: issues a fresh pass for a sample player arriving now, so check-in works without a second device.

## Size and dependencies

The single-file build is about 970 KB (about 340 KB gzipped); `html5-qrcode`, used for the camera scanner on browsers without a built-in QR detector, is the largest part of the increase. Charts and the facility map are small dependency-free SVG components (`components/charts.tsx`, `components/court-map.tsx`) with keyboard support; Recharts and Leaflet were removed. Fonts are subset to Latin (Inter) and Thaana (Noto Sans Thaana) for the Dhivehi preview.


## Regions and the catalogue

`lib/demo/catalog.ts` holds the facilities and courts as mutable arrays with a `resetCatalog()` used by Reset. A facility's region comes from its island (`regionOf`). Accounts carry a `region`, and `me()` works out the facilities an admin manages from it, so a facility added later is in scope straight away. The admin routes `/api/admin/catalog`, `/api/admin/facilities` (POST, PATCH) and `/api/admin/courts` (POST, PATCH) check region scope, validate input (name, rate MVR 50 to 5,000, hours on the hour) and write audit entries. Facility-level audit entries have no court, so they carry `facilityId` in the payload and the audit list filters on it, which keeps one region's facility changes out of the other region's log.
