# Progress checkpoint: building the real stack

Saved so work can resume later. This is the state of the move from the in-browser demo to the stack the revised proposal promises.

## Done and tested
| Area | State | Proof |
| --- | --- | --- |
| PostgreSQL (PostGIS) + `EXCLUDE USING gist` overlap constraint on `tstzrange` | Done | Same slot, partial overlap refused; back-to-back and re-book-after-cancel allowed |
| Append-only, hash-chained audit log | Done | Trigger refuses edits; a forced edit is caught by verification |
| Fastify API (auth, courts, bookings, waitlist, admin, reports, simulator, reset) | Done | `apps/api/tests`: 34 integration tests, all passing |
| Argon2id passwords, HttpOnly JWT cookie, Redis rate limiting, idempotency keys, server-side HMAC QR | Done | `core.test.ts`, `admin.test.ts` |
| Redis TTL holds + BullMQ (hold expiry cascade, reminders, no-show sweep) | Done | Cascade test through the real worker |
| SSE over Redis pub/sub | Done | Seen live in the browser |
| Resend email (logs when no `RESEND_API_KEY`) | Done, untested with a real key | Needs your key |
| Python FastAPI: SARIMA + baseline forecast, hybrid recommender, cold start, fallback | Done | `services/analytics/tests`: 22 pytest tests; 7 API tests incl. a hanging service |
| UI runs against the real API (`pnpm dev:real`) | Done | Booked a slot through the UI; DB, outbox, tour progress and audit all agree |

Concurrency proof: 50 different players booking one slot at once gives 1 booking and 49 conflicts, checked in the table.

## Not finished
1. **Real-mode end-to-end run.** `E2E_REAL=1 pnpm exec playwright test --project=desktop-1440` was started and stopped before finishing. Expect some tests to need adjusting (they were written for the in-browser demo). Then run all four viewports.
2. **k6 load script**, run against the real API; latency p95 and SSE propagation numbers; refresh `docs/evidence`.
3. **CI**: GitHub Actions with Postgres and Redis services, API tests, pytest, e2e.
4. **Docker `web` image** (`apps/web/Dockerfile.real`, referenced by docker-compose.yml but not written) and a full `docker compose up --build` check.
5. **Next.js App Router migration, Recharts, Leaflet** (the proposal's front-end stack). Large; do last.
6. **Deployment files** for Vercel and Railway/Render (can prepare; deploying needs your accounts).
7. **Docs to update** to match the real stack: README, ARCHITECTURE, REQUIREMENTS_TRACEABILITY, SECURITY_CHECKLIST (bcrypt/Argon2id and cookie sessions are now true), MODEL_CARD (ARIMA and collaborative filtering now exist), SCRUM_LOG (restructure to the proposal's seven sprints), USER_STUDY_KIT (add the WhatsApp baseline and SUS ≥ 75, completion ≥ 95% targets).
8. **Things only you can do**: literature review (15–20 sources), usability study, real sprint records, a Resend API key, hosting accounts.

## How to start it again
Docker Desktop must be running.

```powershell
docker compose up -d db redis analytics     # data stores and the Python service
pnpm api                                    # API on :4000 (migrates and seeds on first start)
pnpm dev:real                               # UI on :3000, proxying /api to the API
```

Tests:
```powershell
pnpm api:test                               # API integration tests (needs db, redis, analytics up)
docker compose run --rm analytics pytest -q # Python tests
```

The in-browser demo (`pnpm dev`, `pnpm build`) still works and is unchanged.

## Notes
- The project database is on host port **54329** because a PostgreSQL already runs on this machine at 5433. Redis is on **6380**.
- `DEMO_ONE_CLICK=1` (default locally) lets the sample roles sign in with no password. Set it to 0 for anything that is not a local demo.
- Git push needs your GitHub sign-in; the remote `origin` is set to https://github.com/Saaih10/CourtPulseMV.
