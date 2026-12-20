# Requirements traceability

Maps every item in the project proposal to what exists, where, and how it is checked. **Status** is one of: **Done** (works and is tested), **Prototype** (works, with a stated limit), **Evidence needed** (needs you to run people or collect data), **Out of scope locally** (the proposal assumes a deployment this local build does not have).

## Scope: in-scope items
| Proposal item | Status | Where | Check |
| --- | --- | --- | --- |
| Registration, authentication, role-based access | Prototype | `routes.ts` auth, `login/page.tsx` | `security.test.ts`. Accounts live in the browser |
| Facility search, filtering, GPS suggestions | Done | `app/(app)/page.tsx`, `court-map.tsx` | e2e `demo.spec.ts` |
| Real-time availability and conflict-free booking | Done | `bookings.ts`, `events.ts` | `api.test.ts`, `evidence.test.ts` (50 racers, 0 overlaps) |
| Waitlist and cancellation redistribution | Done | `waitlist.ts` | `rules.test.ts`, `evidence.test.ts` (1 offer, 19 waiting) |
| AI recommendations (preferences, history, proximity) | Prototype | `routes.ts` recommendations, Settings | `features.test.ts`. Rule-based, see [MODEL_CARD.md](MODEL_CARD.md) |
| QR verification | Done | `qr.ts`, `checkin-audit.tsx` | `security.test.ts` (tamper, replay, forge) |
| Admin dashboard, reports, heat map, forecast, pricing | Done | `admin/page.tsx`, `forecast.ts`, `pricing.ts` | `api.test.ts`, `features.test.ts` (CSV, backfill) |
| No-show handling and show-up record | Done | `noshow.ts`, `bumpStat` in `state.ts` | `noshow.test.ts` (grace window, audit entry, waitlist priority, KPI) |
| Persistence across reloads | Prototype | `snapshot.ts`, `persist.ts` | `persistence.test.ts`. Browser storage only, same day, 12-hour limit |
| Notification engine | Prototype | `notify()` in `state.ts`, Settings outbox | `features.test.ts`. Simulated; nothing is sent |
| Calendar integration (ICS, Google) | Done | `routes.ts` ics and calendar-links | `api.test.ts` |

## Objectives
| Objective | Status | Notes |
| --- | --- | --- |
| 1. Literature and algorithm review | Evidence needed | Write in the report. [MODEL_CARD.md](MODEL_CARD.md) lists the techniques actually implemented, to cite honestly |
| 2. Scope and architecture | Done | [ARCHITECTURE.md](ARCHITECTURE.md), this file |
| 3. Agile / Scrum | Evidence needed | Template in [SCRUM_LOG.md](SCRUM_LOG.md); fill from real sprints |
| 4. Concurrent booking and automation engine | Prototype | Transactional locking is shown through the single `createBooking` path and tests. There is no database, so no ACID claim should be made |
| 5. Analytics and recommendations | Prototype | Forecast uses statistical baselines on synthetic history |
| 6. Empirical evaluation | Partly | Concurrency, latency and security tests are automated and in `docs/evidence`. Usability needs people: see [USER_STUDY_KIT.md](USER_STUDY_KIT.md) |

## Technology decisions in the proposal
| Decision | Local build | Say in the report |
| --- | --- | --- |
| Responsive web app and PWA | Done | Manifest, service worker, phone, tablet and desktop layouts |
| Relational database with SERIALIZABLE locking | Out of scope locally | Overlap check is atomic inside one JavaScript turn; a database with row locks or a unique constraint on (court, start) is the production design |
| REST / WebSocket backend | Prototype | The UI uses `/api/*` and an event stream, answered in-browser. The same calls would go to a server |
| Python analytics service | Out of scope locally | Analytics run in TypeScript |
| Cloud hosting, TLS, backups | Out of scope locally | A Dockerfile serves the static build |

## Evaluation plan
| Measure | Status | Where |
| --- | --- | --- |
| Task completion, time, SUS | Evidence needed | [USER_STUDY_KIT.md](USER_STUDY_KIT.md) |
| Concurrency (0 double bookings) | Done | `docs/evidence/RESULTS.md` |
| Latency p95 / p99, propagation | Done (in-process) | `docs/evidence/RESULTS.md`; no network or database in these numbers |
| Security (auth, validation, sessions, QR integrity) | Done, self-assessed | [SECURITY_CHECKLIST.md](SECURITY_CHECKLIST.md) |

## Open items that only you can close
1. Real survey and interview figures for the problem statement: [PROBLEM_STATEMENT_DATA.md](PROBLEM_STATEMENT_DATA.md).
2. Usability sessions (15–25 players, 3–6 admins) and the SUS scores.
3. Sprint records and retrospectives.
4. Dhivehi review by a native speaker: [i18n-todo.md](i18n-todo.md).
