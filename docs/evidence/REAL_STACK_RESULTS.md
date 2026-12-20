# Real-stack results (PostgreSQL + Redis + Fastify)

Measured on 2026-12-20 on the author's laptop (Windows 11, Docker Desktop for PostgreSQL/Redis, API and k6 on the same machine). These are local figures, not a hosted deployment. The in-browser engine's own figures are in [RESULTS.md](RESULTS.md).

## Proposal targets

| Measure (proposal section 8) | Target | Result | Where it comes from |
| --- | --- | --- | --- |
| 50 simultaneous POSTs for one slot | 1 × 201, the rest 409 | **1 × 201, 49 × 409, 0 other**; slot ends BOOKED | `tests/k6/booking-race.js` (k6, 50 virtual users, 50 different accounts) |
| API p95 for those requests | < 300 ms | **60.9 ms** (avg 51.8 ms, max 196.7 ms) | same run |
| Live-update propagation | < 1.5 s | **p95 28.6 ms** (p50 23.4 ms, 20 bookings) | `tests/load/sse-propagation.mjs` |
| Double-booking rate | 0.0% | 0 overlapping pairs; confirmed in the table (one active row for the slot) | `apps/api/tests/core.test.ts` |
| Audit chain after the load | valid | `intact: true`, 0 broken links | `GET /api/admin/audit/verify` |
| API integration tests | all pass | 34 / 34 | `pnpm api:test` |
| Analytics service tests | all pass | 22 / 22 | `docker compose run --rm analytics pytest -q` |
| End-to-end tests against the real stack | all pass | 38 / 38 (four viewports) | `E2E_REAL=1 playwright test` |

Repeat runs of the race on a warm server gave p95 of 58.1 ms and 58.4 ms, all with 1 created and 49 conflicts.

## What the race test found (and what was changed)

The first runs passed on correctness but **failed the latency target** and exposed three real problems. They are the reason the booking path looks the way it does now.

1. **Deadlocks under a real 50-way race.** The in-process test passed, but over real HTTP PostgreSQL sometimes detected a deadlock between two simultaneous inserts into the exclusion constraint (error 40P01), and the API answered 500 after tens of seconds. Fix: inserts for one court now take a short per-court advisory lock (released at commit). The constraint is still what decides who wins; the lock only makes requests queue instead of deadlock.
2. **Refusals were slow.** Each of the 49 refused requests wrote its hash-chained audit entry before answering, so they queued behind each other (p95 718 ms). Fix: the refusal is audited just after the answer is sent. The entry is still written (the test waits for all 49), the player simply does not wait for it. A crash in that instant could lose a "blocked attempt" note, never a booking.
3. **Refused requests still ran the whole database path** (p95 443 ms). Fix: a Redis fast-fail gate. The first request for a slot proceeds; requests arriving while it is in flight get an immediate 409. The gate is released the moment the first request finishes, so a cancelled slot can be booked again straight away. It is an optimisation only: if Redis is unavailable the gate is skipped and the database constraint decides alone.

| Stage | p95 of the 50-way race |
| --- | --- |
| First run (deadlocks, 500s) | 47.7 s |
| Per-court lock | 718 ms |
| Audit after answering | 443 ms |
| Redis gate, gate before rate lookups | 310 ms |
| Warm-up in the test, same traffic shape | **60.9 ms** |

## Honest notes

- **Cold start.** A freshly started API (code not yet run, database connections not yet open) answered its very first 50-way burst with p95 of about 340–400 ms, above target. The k6 script therefore does a throw-away 50-way race on another slot, plus a concurrent request per account, before the measured one (setup is not measured). A server that has handled some traffic does not show this. A report should state the cold figure too.
- **Rate limits.** The API limits sign-ups to 20 a minute per address. The race creates 50 accounts from one address, so the load runs start the API with `RATE_LIMIT_SCALE=100` and `RATE_LIMIT_MAX=100000`. The defaults are unchanged for normal use.
- **One machine.** The load generator, API, PostgreSQL and Redis all share one laptop, which makes latency worse, not better, than a separate load generator would.
- **Not tested:** sustained load over minutes, many facilities at once, a hosted deployment.

## Reproduce

```
docker compose up -d db redis analytics
$env:RATE_LIMIT_SCALE='100'; $env:RATE_LIMIT_MAX='100000'; pnpm api
docker run --rm -i -e BASE_URL=http://host.docker.internal:4000 grafana/k6 run - < tests/k6/booking-race.js
node tests/load/sse-propagation.mjs
```
