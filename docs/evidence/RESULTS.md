# Test evidence

Generated 2026-12-20T06:11:52.293Z by `pnpm evidence` (Node v24.19.0).

The backend runs in-process, so these timings measure the booking rules and data structures, not a network or a database. See the notes in `apps/web/lib/demo/__tests__/evidence.test.ts`.

| Scenario | Result | Refused | Overlaps | Audit |
| --- | --- | --- | --- | --- |
| 50 players, one slot (engine) | 1 booked | 49 refused (SLOT_CONFLICT) | 0 overlapping pairs | 49 blocked events audited |
| 50 API requests, one slot | 1 x 201 | 49 x 409 | 0 overlapping pairs | n/a |
| cancel with 20 waiting | 1 hold created | 1 offered | 19 still waiting | 0 overlapping pairs |

| Endpoint | p50 ms | p95 ms | p99 ms | max ms |
| --- | --- | --- | --- | --- |
| GET /api/courts | 2.43 | 3.94 | 4.40 | 4.79 |
| GET /api/courts/:id/availability | 0.24 | 0.45 | 0.55 | 0.82 |
| GET /api/recommendations | 2.10 | 2.65 | 2.82 | 3.18 |
| GET /api/bookings | 0.65 | 0.86 | 1.02 | 4.87 |
| POST /api/bookings (conflict path) | 0.56 | 0.77 | 0.91 | 1.47 |
| GET /api/admin/kpis (100 calls) | 10.34 | 15.81 | 19.44 | 21.84 |
| GET /api/admin/heatmap (100 calls) | 18.90 | 24.81 | 25.98 | 33.10 |
| GET /api/admin/forecast (100 calls) | 1.52 | 2.37 | 2.57 | 5.58 |
| GET /api/admin/bookings.csv (100 calls) | 38.10 | 56.25 | 63.05 | 69.99 |

Sample data under test: 20 courts, 10326 bookings, 402 audit entries in memory.

Propagation: booked slot reads back as YOURS on the next availability call, 2.1 ms after the request started.
