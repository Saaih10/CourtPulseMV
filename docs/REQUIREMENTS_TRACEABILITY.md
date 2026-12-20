# Requirements traceability

Maps each commitment in the **revised project proposal** to what exists, where, and how it is checked. Status values: **Done** (works, tested), **Partly** (works with a stated limit), **Evidence needed** (needs people or data only the author can supply), **Not done**.

## Architecture (proposal section 3 and 5)
| Proposal | Status | Where | Check |
| --- | --- | --- | --- |
| Half-open `[start, end)` slots, UTC+5, Friday prayer closure 11:30–13:30, 14-day horizon, 6-booking cap | Done | `apps/api/src/domain/bookings.ts`, `pricing.ts` | `core.test.ts` |
| PostgreSQL `TSTZRANGE` and GiST `EXCLUDE` constraint on active bookings | Done | `apps/api/migrations/001_init.sql` | `core.test.ts`: 50 players, 1 booking, 49 conflicts, checked in the table |
| Idempotency keys | Done | `idempotency.ts` | `core.test.ts` |
| SSE live availability | Done | `routes`/`server.ts`, `events.ts` (Redis pub/sub) | `tests/load/sse-propagation.mjs` |
| Waitlist: priority score, 15-minute Redis TTL hold, BullMQ cascade worker | Done | `domain/waitlist.ts`, `queue.ts`, `worker.ts` | `core.test.ts` (offer, claim, decline cascade) |
| Hybrid recommender in a Python FastAPI service | Done | `services/analytics/app/recommend.py` | `test_recommend.py`; `analytics.test.ts` |
| Collaborative, content and spatial (PostGIS) signals; explanation tags; sold-out alternatives | Done | `recommend.py`, `routes/player.ts` | same |
| Cold start and graceful fallback to rule-based ranking | Done | `domain/recommend.ts` | `analytics.test.ts` (service down, service hanging) |
| 7/14/30-day forecasts, seasonal ARIMA, rolling validation, MAE and RMSE | Done | `services/analytics/app/forecast.py` | `test_forecast.py`; `analytics.test.ts` |
| Heat map separating prayer closure from 0% demand | Done | `domain/analytics.ts`, admin hub | `admin.test.ts` |
| Advisory pricing that needs admin approval | Done | `routes/admin.ts`, `domain/analytics.ts` | `admin.test.ts` |
| Signed short-lived QR; reject expired, replayed, wrong-facility; camera or reference | Done | `qr.ts`, `routes/admin.ts` | `admin.test.ts` (incl. two simultaneous scans) |
| Hash-chained audit log | Done | `audit.ts`; append-only trigger | `admin.test.ts` (forced edit is detected) |
| Walk-in and phone booking, `.ics` and Google Calendar | Done | `routes/admin.ts`, `routes/player.ts` | `admin.test.ts` |
| Notification engine, email via Resend | Partly | `notify.ts` | Email is sent only with a `RESEND_API_KEY`; without one it is recorded as "logged". SMS is always only recorded |
| Roles Player, Facility Admin, Super Admin; RBAC | Done | `auth.ts`, route guards | `admin.test.ts` |
| Argon2id hashing, HttpOnly JWT sessions | Done | `auth.ts` | `core.test.ts` |
| Rate limiting | Done | `@fastify/rate-limit` with Redis | configured in `server.ts` |
| PWA, responsive | Done | `apps/web` | e2e at four viewports |
| Frontend on Next.js, charts in Recharts/ECharts, maps in Leaflet | **Deliberately different** | Vite + React single-page app; hand-built SVG chart (`components/charts.tsx`) and island map (`components/court-map.tsx`) | Reason: the system must run offline. Leaflet needs map tiles from the internet, so the map would be blank offline; the SVG versions work offline, are keyboard and screen-reader accessible, and let the demo build into one file. A framework change would also add a server runtime and put the 38 end-to-end tests at risk. State this in the report as a justified deviation |
| Hosting on Vercel and Railway/Render | Not applicable | The system is built to run locally and offline: `docker compose up` / `scripts/start.ps1` (see `docs/DEMO_DAY.md`) | State the change of plan in the report |
| GitHub Actions gates | Done | `.github/workflows/ci.yml` | Runs on push |

## Evaluation plan (proposal section 8)
| Measure | Target | Status | Evidence |
| --- | --- | --- | --- |
| Double-booking rate | 0.0% (1 created, rest 409) | Done | `tests/k6/booking-race.js`, `core.test.ts` |
| API p95 | < 300 ms | Measured on this machine | `docs/evidence/` (k6 output) |
| SSE propagation | < 1.5 s | Measured on this machine | `tests/load/sse-propagation.mjs` |
| Forecast beats naive baseline on MAE and RMSE | lower than baseline | Done at 6 of 7 facilities, on synthetic history | `forecast.py` chooses a model only if it beats the baseline on both; the Arena stays on the baseline and says so. Table: `docs/REPORT_DRAFT.md` 5.5 |
| 100% graceful fallback if the AI service times out | 100% | Done | `analytics.test.ts` |
| Argon2id, HttpOnly sessions, RBAC isolation, OWASP checks | zero unauthorised access | Done (self-assessed) | `docs/SECURITY_CHECKLIST.md` |
| 100% rejection of expired or replayed QR; valid audit chain | 100% | Done | `admin.test.ts` |
| UAT: 15–20 players, 3–5 admins, SUS ≥ 75, completion ≥ 95%, vs WhatsApp | targets | **Evidence needed** | Kit: `docs/USER_STUDY_KIT.md` |

## Methodology and academic items
| Item | Status |
| --- | --- |
| Literature review, 15–20 sources, UWE Harvard | Evidence needed (the author writes this) |
| Seven two-week sprints with verification gates | Template in `docs/SCRUM_LOG.md`; real dates and retrospectives needed |
| Ethics: informed consent, no real financial data | Consent text is in the study kit |

## Honest limits
- The forecast is trained and validated on **synthetic** history, as the proposal's ethics section allows. It shows the method works, not that it predicts real Maldivian demand.
- Latency and propagation figures are from one laptop, not a hosted deployment.
- Email leaves the machine only with a Resend key; SMS is never sent.
- The one-click sample roles are a local convenience (`DEMO_ONE_CLICK=1`); turn them off for anything else.
