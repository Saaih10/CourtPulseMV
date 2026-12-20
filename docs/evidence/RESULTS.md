# Test evidence

Generated 2026-12-20T06:46:41.018Z by `pnpm evidence` (Node v24.19.0).

The backend runs in-process, so these timings measure the booking rules and data structures, not a network or a database. See the notes in `apps/web/lib/demo/__tests__/evidence.test.ts`.

| Scenario | Result | Refused | Overlaps | Audit |
| --- | --- | --- | --- | --- |
| 50 players, one slot (engine) | 1 booked | 49 refused (SLOT_CONFLICT) | 0 overlapping pairs | 49 blocked events audited |
| 50 API requests, one slot | 1 x 201 | 49 x 409 | 0 overlapping pairs | n/a |
| cancel with 20 waiting | 1 hold created, 1 offered | 19 still waiting | 0 overlapping pairs | n/a |

| Endpoint | p50 ms | p95 ms | p99 ms | max ms |
| --- | --- | --- | --- | --- |
| GET /api/courts | 1.74 | 2.69 | 3.08 | 5.65 |
| GET /api/courts/:id/availability | 0.22 | 0.43 | 0.45 | 0.56 |
| GET /api/recommendations | 1.18 | 2.30 | 2.53 | 2.68 |
| GET /api/bookings | 0.32 | 0.41 | 0.62 | 0.94 |
| POST /api/bookings (conflict path) | 0.29 | 0.46 | 0.52 | 0.55 |
| GET /api/admin/kpis (100 calls) | 11.04 | 14.87 | 16.64 | 17.74 |
| GET /api/admin/heatmap (100 calls) | 14.05 | 18.66 | 20.11 | 20.23 |
| GET /api/admin/forecast (100 calls) | 0.76 | 1.41 | 1.53 | 3.02 |
| GET /api/admin/bookings.csv (100 calls) | 26.48 | 31.76 | 34.04 | 37.44 |

Sample data under test: 20 courts, 10326 bookings, 402 audit entries in memory.

Propagation: booked slot reads back as YOURS on the next availability call, 1.1 ms after the request started.
