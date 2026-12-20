# Demo-day checklist (works with no internet)

## The day before (with internet, once)
- [ ] `git pull` the latest, then `.\scripts\start.ps1`. The first run builds the images, which needs the internet.
- [ ] Open http://localhost:8088 and click through once. Then `.\scripts\stop.ps1`.
- [ ] Turn the Wi-Fi off and run `.\scripts\start.ps1` again. It should start with no network. Fix anything that does not before the day.
- [ ] Keep the in-browser demo as a backup: `pnpm build` and open `apps/web/dist/index.html` (a single file, no server needed).
- [ ] Charge the laptop. Close programs that use ports 8088, 4000, 8000, 6380 or 54329. (Your own local web server on 8080 and PostgreSQL on 5433 do not clash.)

## Before you present
1. Start Docker Desktop and wait until it says it is running.
2. `.\scripts\start.ps1 -Reset` puts the sample data back as new.
3. In the app, the **Demo bar** at the top has the guided tour and Reset. Pick "Viewing as" to switch between Player, Facility admin and Super admin without signing out.

## Suggested 8-minute script
| Min | Show | Point to make |
| --- | --- | --- |
| 0–1 | Problem: WhatsApp booking, double bookings | The proposal's problem statement |
| 1–3 | Player: Discover, book a slot, QR pass | Recommendation tags explain *why* a court is suggested |
| 3–4 | Second player joins the waitlist; the first cancels | Fair waitlist: 15-minute hold, countdown, automatic cascade |
| 4–5 | Open the same slot in two windows and book in both | Only one wins; the other gets "slot just taken" (database constraint) |
| 5–6 | Admin: heat map (prayer closure shown separately), forecast with MAE/RMSE vs baseline | The forecast is only used when it beats the naive baseline |
| 6–7 | Pricing suggestion: approve it, see the audit entry; "Verify audit log" | Tamper-evident hash chain |
| 7–8 | Terminal: the k6 race (1 booking, 49 conflicts, p95 61 ms) | Evidence, in `docs/evidence/REAL_STACK_RESULTS.md` |

## If something goes wrong
| Symptom | Fix |
| --- | --- |
| Page will not load | `docker compose ps`, then `docker compose logs api` |
| Data looks odd | `.\scripts\start.ps1 -Reset` |
| Port already in use | Close the other program, or change the left side of the port in `docker-compose.yml` |
| Docker will not start | Use the single-file demo: open `apps/web/dist/index.html` |
| "Google Calendar" or "Directions" does nothing | They need the internet. Use the `.ics` download instead (works offline) |

## What to say about "offline"
Everything runs on this laptop: database, queue, analytics service, API and web server. Email is recorded in the in-app outbox instead of being sent (no Resend key, no internet), and SMS is always only recorded. Two buttons open Google pages and need the internet.
