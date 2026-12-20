# Usability study kit

Everything needed to run the evaluation in section 6 of the proposal: 15–25 players and 3–6 facility admins, with task completion, booking time and SUS. **This kit contains no results.** Fill in the results sheet from real sessions; do not estimate.

## Targets from the proposal
| Measure | Target |
| --- | --- |
| System Usability Scale (SUS) | **75 or more** |
| Task completion rate | **95% or more** |
| Booking time and admin effort | **measurably lower than the manual WhatsApp way** |

Sample: **15–20 recreational players and 3–5 facility administrators** (the proposal's numbers).

## The WhatsApp baseline (needed for the comparison)
The proposal compares against manual WhatsApp booking, so each participant also does the **same booking task the old way**, in a counterbalanced order (half start with CourtPulse, half with WhatsApp):

1. Give the participant a scenario: *book a futsal court in Hulhumalé for tomorrow at 20:00 for 60 minutes*.
2. **WhatsApp condition:** they message a prepared set of 3 mock venue contacts (you or a helper reply from a script with realistic delays and one venue that says the slot is taken). Time from starting until they hold a confirmed slot, and count the messages sent.
3. **CourtPulse condition:** the same scenario in the app (tasks P1 to P2). Time it the same way.
4. For admins: take one phone booking and find one free slot using a paper or spreadsheet mock, versus the app (task A5). Time both.

Record the times in the results sheet (condition column: whatsapp or courtpulse). Report the mean difference and its range, not just the mean.

## Before you start
- Run the demo locally (`pnpm dev`, then open the address it prints) on a laptop, and have a phone ready for two of the tasks.
- Press **Reset** in the demo bar before every participant so each one starts from the same data.
- Do not explain the interface. Read each task aloud, then stay quiet and time it.
- Record: did they finish, how long, and what they said or hesitated on.
- Ask for verbal consent first (text below). Store only a participant number, no names.

### Consent (read aloud)
> This is a student project testing a court-booking prototype. You are testing the system, not yourself. It uses sample data only. You can stop at any time. I will note how long tasks take and what you say, under a participant number, not your name. Is that OK?

## Player tasks (about 10 minutes)
Start from the sign-in page. Use **Create account** for task P0 so registration is tested; use the sample Player role afterwards if you want a booking history.

| # | Task | Done when | Time limit |
| --- | --- | --- | --- |
| P0 | Create an account and sign in | You see the Discover page | 120 s |
| P1 | Find a futsal court in Hulhumalé Phase 2 with a free slot tomorrow evening | A court drawer is open on tomorrow | 120 s |
| P2 | Book a slot and say how much you would pay and where | Booking confirmed; they say MVR amount and "at the desk" | 120 s |
| P3 | Open your QR pass and tell me when it can be scanned | They read the check-in window | 90 s |
| P4 | Find a full slot and join the waitlist | Waitlist entry exists | 120 s |
| P5 | When the offer arrives (about 7 seconds later), claim the slot | Booking confirmed from the offer | 90 s |
| P6 | Add one booking to your calendar | A .ics file downloads or Google Calendar opens | 90 s |
| P7 | Set your favourite sport and see it affect the ranking | "Your preferred sport" appears on a court | 120 s |
| P8 | Cancel a booking | Booking shows as cancelled | 60 s |

## Facility admin tasks (about 12 minutes)
Use the sample **Facility admin · Hulhumalé** role.

| # | Task | Done when | Time limit |
| --- | --- | --- | --- |
| A1 | Find the busiest hour of the week | They name the day and hour from the heat map | 90 s |
| A2 | Open the forecast and say which model is used and why | They mention the lower error (MAE) | 120 s |
| A3 | Approve one pricing suggestion | Status shows approved | 90 s |
| A4 | Check in a player using the **Use a sample pass** button | Check-in confirmed | 120 s |
| A5 | Take a phone booking for a caller | Booking appears, logged as phone | 150 s |
| A6 | Verify the audit log has not been tampered with | "Intact" result | 90 s |
| A7 | Export last month's bookings | A CSV downloads | 60 s |
| A8 | Add a new court to a facility | Court appears in the list | 150 s |

## SUS questionnaire
Give this after the tasks. Each answer is 1 (strongly disagree) to 5 (strongly agree).

1. I think that I would like to use this system frequently.
2. I found the system unnecessarily complex.
3. I thought the system was easy to use.
4. I think that I would need the support of a technical person to be able to use this system.
5. I found the various functions in this system were well integrated.
6. I thought there was too much inconsistency in this system.
7. I would imagine that most people would learn to use this system very quickly.
8. I found the system very cumbersome to use.
9. I felt very confident using the system.
10. I needed to learn a lot of things before I could get going with this system.

**Scoring.** For odd items (1, 3, 5, 7, 9) take the answer minus 1. For even items (2, 4, 6, 8, 10) take 5 minus the answer. Add the ten values and multiply by 2.5. The result is 0–100. A score of about 68 is the commonly quoted average; above 80 is excellent.

Add two open questions: *What was the most confusing part?* and *What would you change first?*

## Results sheet
Copy `docs/study/results-template.csv` and add one row per participant per task. SUS answers (1 to 5) go in the `answer` column of the `sus` rows. Then run:

```powershell
node docs/study/score.mjs path\to\your-results.csv
```

It prints task completion against the 95% target, SUS against 75, and the time saved against the WhatsApp way (W1 compared with P1 for the same participants). It only calculates; with no data it says so. The same figures, worked out by hand:

- **Task completion rate** = tasks completed / tasks attempted (per task and overall).
- **Mean booking completion time** = average seconds for P1 to P2 (players).
- **SUS** = mean of the per-participant SUS scores, with the minimum and maximum.
- **Admin efficiency** (optional) = time for the same schedule task (take a phone booking, find a free slot) done the old way (WhatsApp or phone, on a mock) versus in the system.

## Report table to fill
| Measure | Players (n = __) | Admins (n = __) |
| --- | --- | --- |
| Task completion rate; target 95% | __ % | __ % |
| Mean time, search to booked | __ s | n/a |
| Mean SUS (range); target 75 | __ (__–__) | __ (__–__) |
| Mean time, WhatsApp way | __ s | __ s |
| Mean time reduction vs WhatsApp | __ % | __ % |
| Most common problem | __ | __ |
