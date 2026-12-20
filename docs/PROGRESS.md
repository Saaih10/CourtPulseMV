# Progress and handoff

Last updated 2026-12-20. The project runs as a real stack, locally and offline, and as an in-browser demo.

## Done and checked
| Area | State | Proof |
| --- | --- | --- |
| Real stack: PostgreSQL + PostGIS exclusion constraint, Redis, BullMQ, Fastify, Python analytics, nginx | Done | `docker compose up` works end to end (page, API proxy, live stream, headers) |
| One-command start | Done | `scripts/start.ps1`, `scripts/stop.ps1`, `docs/DEMO_DAY.md` |
| 50-player race on one slot | 1 × 201, 49 × 409, p95 61 ms (target < 300) | `tests/k6/booking-race.js`, `docs/evidence/REAL_STACK_RESULTS.md` |
| Live-update propagation | p95 29 ms (target < 1.5 s) | `tests/load/sse-propagation.mjs` |
| Forecast beats the naive baseline | 6 of 7 facilities; the Arena correctly stays on the baseline | `docs/REPORT_DRAFT.md` 5.5 |
| Tests | 110 unit, 34 API, 25 Python, 38 end to end on the real stack | `pnpm test`, `pnpm api:test`, `pytest`, `E2E_REAL=1 playwright test` |
| Docs | Rewritten for the real stack | traceability, security, model card, architecture, sprint log, study kit, report draft |
| Study tooling | SUS and completion scoring, WhatsApp comparison | `docs/study/score.mjs` (tested on made-up data only) |

## Not done
1. **Next.js App Router, Recharts, Leaflet: deliberately not used.** The interface is a Vite + React app with its own SVG chart and island map. Reasons: the system must run offline (Leaflet needs internet map tiles), the existing versions are accessible and keyboard-operable, and a framework change would add risk without any benefit offline. This is a stated deviation from the proposal; if your supervisor needs the libraries named, Recharts can replace `components/charts.tsx` and Leaflet (with a bundled local island layer instead of tiles) can replace `components/court-map.tsx` without touching the rest of the app.
2. **Things only you can do:** the literature review, the usability study and its results, real sprint records, a native-speaker review of the Dhivehi text. A Resend key is optional (without it, email is recorded, not sent).
3. **Hosting** on Vercel or Railway is intentionally dropped: the project is built to run offline on a laptop.

## Start it
```powershell
.\scripts\start.ps1            # opens http://localhost:8088
.\scripts\start.ps1 -Reset     # sample data back as new
.\scripts\stop.ps1
```
For development: `docker compose up -d db redis analytics`, `pnpm api`, `pnpm dev:real` (UI on :3000).

## Notes
- The project database is on host port **54329** (your own PostgreSQL uses 5433), Redis on **6380**, and the containerised site on **8088** (a local Apache already uses 8080).
- `DEMO_ONE_CLICK=1` lets the sample roles sign in with no password. Turn it off for anything but a local demo.
- Load tests need `RATE_LIMIT_SCALE=100` and `RATE_LIMIT_MAX=100000` on the API, because they create dozens of accounts from one address.
- Pushing to GitHub needs your own sign-in; remote `origin` is https://github.com/Saaih10/CourtPulseMV.
