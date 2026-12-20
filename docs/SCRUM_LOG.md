# Scrum log

The proposal commits to **seven two-week sprints**, each ending with a demo, a verification gate and a retrospective. This file holds the plan and the evidence. **Dates, velocity and retrospective answers must come from your real sprints; nothing below is filled in as if it happened.**

## Sprint plan from the proposal (with the evidence that exists in the repository)
| Sprint | Proposal deliverables | Verification gate | Where the work is |
| --- | --- | --- | --- |
| 1–2 Foundation | Monorepo, PostgreSQL schema with `btree_gist` overlap constraints, RBAC authentication, venue/court CRUD, Malé/Hulhumalé seed data | Schema migration tests, RBAC unit tests (Vitest) | `apps/api/migrations`, `src/auth.ts`, `src/seed.ts`; `core.test.ts`, `admin.test.ts` |
| 3–4 Real-time core | Atomic booking API, SSE live availability, waitlist queue, Redis TTL hold and cascade worker, walk-in admin booking, `.ics` export | Concurrency race tests, waitlist cascade integration tests | `domain/bookings.ts`, `domain/waitlist.ts`, `queue.ts`, `worker.ts`; `tests/k6/booking-race.js` |
| 5–6 Intelligence | Python FastAPI service: hybrid recommendations, ARIMA forecaster, heat maps, advisory pricing | MAE/RMSE validation scripts (pytest), cold-start fallback checks | `services/analytics`; `analytics.test.ts` |
| 7 Hardening and UAT | Signed QR check-in, hash-chained audit, notifications, OWASP checks, k6 load benchmarks, UAT | Playwright E2E, k6 50+ parallel requests, SUS analysis | `routes/admin.ts`, `docs/SECURITY_CHECKLIST.md`, `tests/k6`, `apps/web/e2e`, `docs/USER_STUDY_KIT.md` |

## Per-sprint record (copy one block per sprint, seven in all)

### Sprint __ (dates: ____ to ____)
- **Goal:**
- **Stories committed / done:**
- **Demo (what was shown, to whom):**
- **Verification gate result:** (paste the test output or screenshot)
- **Stakeholder feedback and what changed because of it:**

| Keep doing | Stop doing | Try next |
| --- | --- | --- |
| | | |

## Product backlog status
| ID | Story | Status |
| --- | --- | --- |
| US-01 | Search courts by island, sport, date, time | Done |
| US-02 | Book a slot; never double-booked | Done (database constraint) |
| US-03 | Join a waitlist; 15-minute hold; cascade | Done |
| US-04 | Recommendations from history, preferences, distance | Done (Python service) |
| US-05 | Signed QR pass at the desk | Done |
| US-06 | Add a booking to a calendar | Done |
| US-07 | Create an account and sign in | Done (Argon2id, cookie session) |
| US-08 | Notifications for bookings, cancellations, offers, reminders | Done (email needs a Resend key) |
| US-09 | Occupancy, heat map, forecast, pricing advice | Done |
| US-10 | Export booking reports | Done (CSV) |
| US-11 | Check players in and verify the audit log | Done |
| US-12 | See how many cancelled slots were recovered | Done |
| US-14 | Unattended bookings become no-shows automatically | Done |
| US-16 | Frontend on Next.js with Recharts and Leaflet | Not done |
| US-17 | Cloud deployment (Vercel, Railway/Render) | Not done (needs accounts) |

## Ceremonies checklist
- [ ] Planning notes for every sprint
- [ ] Review with a screenshot or recording
- [ ] Retrospective with one concrete change carried forward
- [ ] Backlog re-ordered after stakeholder feedback (record what moved and why)

`git log --since="<start>" --until="<end>" --oneline` lists each sprint's commits. Commit at the end of every sprint at least.
