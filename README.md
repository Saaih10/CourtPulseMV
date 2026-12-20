# CourtPulse MV — demo

A clickable demo of court booking and analytics for futsal, badminton and turf football in **Malé and Hulhumalé, Maldives**. It runs entirely in the browser with pre-seeded sample data: no server, database or sign-up.

![Discover at 1440px](docs/screenshots/discover-desktop-1440.png)

A 60-second tour of the new features: [docs/walkthrough.gif](docs/walkthrough.gif).


## Run it

Requires Node 20+ and pnpm 10.

```bash
pnpm install
pnpm dev          # http://localhost:3000, with hot reload
pnpm build        # writes apps/web/dist/index.html: one self-contained file
pnpm preview      # serves the build on http://localhost:3000
```

`apps/web/dist/index.html` works from any static host, a shared drive or a sandboxed frame. With Docker: `docker build -f apps/web/Dockerfile -t courtpulse-demo . && docker run -p 8080:80 courtpulse-demo`.

## What this is, and what it is not

A **local college prototype**. The user interface calls `/api/*` and opens a live event stream exactly as it would against a real server, but a sample-data backend inside the page answers. That means:

- **Real in the demo:** the booking rules (no double bookings, 409 on overlap), waitlist with 15-minute holds, signed single-use QR passes, the hash-chained audit log, forecasting, pricing advice, accounts with salted password hashes, a simulated notification outbox, CSV reports.
- **Not real:** there is no database, no server, no email or SMS gateway and no cloud hosting. State is saved in your browser (IndexedDB) for the rest of the day, so a reload keeps your account, bookings and preferences; Reset or a new day starts from fresh sample data. There is no shared server copy. Read [docs/MODEL_CARD.md](docs/MODEL_CARD.md) for what the "AI" does, and [docs/REQUIREMENTS_TRACEABILITY.md](docs/REQUIREMENTS_TRACEABILITY.md) for how each requirement in the proposal maps to the code, with its limits.

## What you can do

The first screen offers sign in, create account, or a one-click role picker. Pick a role with one click; switch role any time from the bar at the top. A created account is a player and needs its password to sign in; the sample roles need none.

| Role | Sample person | Try |
| --- | --- | --- |
| Player | Aisha Rasheed | Search courts, see recommended courts, book a slot, show a QR pass, join a waitlist and claim a live offer, cancel |
| Facility admin | Ibrahim Naseem (Hulhumalé Futsal Arena and Central Park) | Admin hub tabs: Overview (KPIs, heat map drill-down), Forecast (re-run, backtest), Pricing (approve or dismiss advisory changes), Check-in & audit (scan, paste a pass code, type a booking reference, **Use a sample pass**, verify the audit log) |
| Super admin | Mariyam Shifa (all seven facilities) | Switch facility, generate pricing, check in at any facility, audit |

- **Discover:** a slim filter bar (island, sport, date, time, Near Me) with a **More filters** popover for sort, surface, radius and shortcuts, a clean court list and a List/Map toggle. Selecting a court opens a details drawer with back navigation, a day strip, a 60/90 toggle, a large slot grid and one primary button (**Book slot** or **Join waitlist**). Payment is at the desk in MVR; there is no online payment.
- **Map pins:** green = open at the chosen time, dotted teal = full but a nearby free time exists, dashed amber = full.
- **Prayer closure vs 0% demand:** on the heat map, Friday 11:30–13:30 is a dotted indigo "Prayer" cell with its own legend entry, so a closed hour never reads as an empty one.
- **Hold countdowns:** every waitlist timer, "Hold ends" time and badge is derived from one expiry timestamp, so the minutes left and the clock time cannot disagree.
- **Guided tour:** the demo bar stays one line. The **Guided tour** button opens a panel with five steps per role, each with a hint and a link to the right page; a "Next:" shortcut sits in the bar on wide screens. A step ticks off only when you do it (the pass that pops up after booking doesn't count as "Show your QR pass").
- **Reset:** puts the sample data and tour back to the start. A reload keeps your data (see above); only Reset or a new day starts over.
- **Live waitlist offers:** join a full slot where you would be first in line, and the current holder cancels about 7 seconds later. The offer arrives live with a 15-minute countdown.
- **Front-desk booking (walk-in and phone):** on Check-in & audit, an admin books a free slot for a player at the desk (today or tomorrow, logged as `BOOKING_WALK_IN`) or for a caller on the phone (any day in the 14-day window, needs a 7-digit Maldivian number, confirmed rather than checked in, logged as `BOOKING_PHONE` with only the last four digits). Both use the same overlap check as online booking and show the amount to collect in MVR.
- **Regional admins and Facilities & courts:** there is one facility admin per region (Hulhumalé, covering Phases 1 and 2, and Malé), and each manages only the facilities in their own region. The Super Admin manages both. The admin hub's Facilities & courts tab lets an admin add and edit facilities (name, island, address) and courts (name, surface, indoor or outdoor, opening hours, base rate in MVR). A court's sport is fixed once created. Opening hours cannot be cut past a booking that already exists, and old bookings keep the price they were booked at. Every change is written to the hash-chained audit log under the admin's name (`FACILITY_CREATED`, `FACILITY_UPDATED`, `COURT_CREATED`, `COURT_UPDATED`). Reset restores the sample catalogue.
- **Views and layout:** Discover has List, Map and Split views. The navigation rail is expanded above 1400px, an icon rail from 768 to 1399px, and a bottom tab bar below 768px. On phones, tables become stacked cards, so only the heat map scrolls sideways.
- **Installable PWA:** web manifest, icons and a service worker that caches the app shell so the demo opens offline (service workers need https or localhost; sandboxed previews skip registration).
- **Camera scanner:** uses the browser's QR detector where there is one (Chrome, Android) and `html5-qrcode` elsewhere (Safari on iPhone, Firefox). If the camera is blocked, paste the pass code or type the booking reference.
- **How the queue moved:** on Waitlists, each entry has a timeline of joins, releases, offers, declines, expiries and claims. It never names other players. **Skip the wait** expires your 15-minute hold on the spot so you can watch the cascade.
- **Simulate busy Friday (admins):** 12 players race for one Friday-evening slot (1 booked, 11 blocked), a waitlist forms, the booking is cancelled, offers cascade and no-shows are recorded. The result window links to the audit log.
- **Forecast backtest:** the admin hub shows actual demand against both models across the four validation folds, with MAE per model; the lower-error model is used.
- **Accessibility:** arrow-key navigation in the slot grid and heat map, a skip link, visible focus, text and striped cues for busy cells (not colour alone), and reduced-motion support.
- **Offline and error states:** an offline banner pauses booking; failed loads show a message with **Try again**.
- **Dhivehi (preview):** the globe button in the top bar switches navigation, headings, key buttons and status labels to Dhivehi with right-to-left layout. These strings have not been reviewed by a native speaker; anything untranslated stays in English.
- Calendar export downloads an `.ics` file; Google Calendar opens in a new tab.
- **Accounts:** create an account (name, email, a password with 8+ characters including a letter and a number) or sign in. Passwords are stored as salted hashes; five wrong attempts lock the account for five minutes; the error never says whether the email exists.
- **Notifications outbox (simulated):** Settings shows every email and text the system would send for a booking, cancellation, waitlist offer, expired hold, plus a scheduled one-hour reminder. Nothing is actually sent.
- **Automatic no-shows:** a booking that is not checked in within 15 minutes of its start becomes a no-show. It is written to the audit log, counted against the player (which lowers their waitlist priority), added to the no-show rate on the admin hub, and the player is told. A check-in counts as a completed session. In a real deployment this is a scheduled job; in the demo it runs before every request and every 30 seconds.
- **Saved in your browser:** accounts, bookings, waitlists, preferences, the outbox and the audit log survive a reload for the rest of the day. Reset or a new day starts again from fresh sample data.
- **Preferences:** Settings lets a player set a favourite sport, usual time of day and budget. Discover ranks matching courts higher and says why.
- **Bookings report:** admins export a facility's bookings as CSV (last 30 days and the next 14). Each export is written to the audit log.
- **Backfill metric:** the Operations hub shows how many cancelled slots in the last 30 days were booked again, and how many waitlist offers went out.
- **Evidence for the evaluation plan:** `pnpm evidence` runs the concurrency test (50 players, one slot: 1 booked, 49 refused, 0 overlaps) and measures API latency. Results are in [docs/evidence/RESULTS.md](docs/evidence/RESULTS.md). The security checks are mapped in [docs/SECURITY_CHECKLIST.md](docs/SECURITY_CHECKLIST.md).

## Sample data

7 fictional facilities and 20 courts at approximate real locations, about 80 sample players, 8 weeks of history and 2 weeks of upcoming bookings. Opening hours, the Friday 11:30–13:30 prayer closure, Sunday-start weeks and Maldives time (UTC+5) are all applied. Data is generated deterministically on load, so every visitor starts from the same state.

## How it works

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). In short: the real UI calls `/api/*` and opens a live event stream exactly as it would against a server; `apps/web/lib/demo/` answers those calls in the browser with the same rules the product specifies (half-open slots, 409 on overlap, waitlist priority score, 15-minute holds with cascade, signed short-lived QR codes with replay protection, a hash-chained audit log, rolling-backtest forecasts and advisory pricing).

## Tests

```bash
pnpm typecheck
pnpm test                  # Vitest: 92 tests on the demo rules and API (conflicts, caps, 14-day horizon, idempotency, rate-rule precedence, reference check-in, waitlist cascade, QR, canonical audit chain, forecast, pricing, hold clock) plus security, accounts, outbox, CSV, concurrency and latency checks
pnpm build && pnpm e2e    # Playwright: role flows, walk-in, simulator, keyboard, offline and error states, Dhivehi, plus 4 viewports
```

Uses the installed Google Chrome; set `PW_CHANNEL=chromium` after `npx playwright install chromium` to use Playwright's own browser.

## Layout

```
apps/web
├── index.html, main.tsx      entry point and in-memory router
├── app/                      screens: Discover, My Bookings, Waitlists, admin hub, QR check-in, Settings, role picker
├── components/               shell, demo bar and guided tour, slot grid, map, QR pass, UI kit
├── lib/demo/                 the in-browser backend, split by concern (state, bookings, waitlist, timeline,
│                             scenario, forecast, pricing, qr, routes) with unit tests in __tests__/
├── lib/i18n.tsx              English and Dhivehi (preview) strings
├── lib/                      API client, router, formatting, types
└── e2e/                      Playwright tests
docs/ARCHITECTURE.md          how the demo is built
```

## Keyboard shortcuts

`/` search · `g` then `d` `b` `w` `a` `c` `s` to jump between pages · `1` / `2` for 60 or 90 minutes · `[` collapse the rail · `?` list all shortcuts.
