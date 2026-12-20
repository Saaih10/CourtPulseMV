# Scrum log (template)

The proposal commits to two-week sprints with a demo, test check and retrospective at the end of each. This file is where that evidence lives. **The dates, velocity and retrospective answers must come from your real sprints.** Nothing below is filled in as if it happened.

## Product backlog (from the proposal's scope)
Priority 1 is the core claim, so it goes first.

| ID | Story | Priority | Status in the code today |
| --- | --- | --- | --- |
| US-01 | As a player I can search courts by island, sport, date and time | 1 | Done |
| US-02 | As a player I can book a slot and the system never double-books it | 1 | Done (overlap check, tests, concurrency evidence) |
| US-03 | As a player I can join a waitlist and get a 15-minute hold when a slot opens | 1 | Done |
| US-04 | As a player I get recommendations that reflect my history, preferences and distance | 2 | Done (rule-based, see MODEL_CARD.md) |
| US-05 | As a player I can show a signed QR pass at the desk | 2 | Done |
| US-06 | As a player I can add a booking to my calendar | 3 | Done (.ics and Google Calendar) |
| US-07 | As a player I can create an account and sign in | 2 | Done (accounts live in the browser) |
| US-08 | As a player I get notifications for bookings, cancellations, offers and reminders | 2 | Done as a simulated outbox |
| US-09 | As an admin I see occupancy, a heat map, a forecast and pricing advice | 1 | Done |
| US-10 | As an admin I can export booking reports | 2 | Done (CSV) |
| US-11 | As an admin I can check players in and verify the audit log | 2 | Done |
| US-12 | As an admin I see how many cancelled slots were recovered | 3 | Done |
| US-14 | As an admin, unattended bookings are marked as no-shows automatically and count against the player | 2 | Done |
| US-15 | As a participant, my account and bookings survive a page reload | 2 | Done (same day, browser storage) |
| US-13 | A real server, database and hosted deployment | out of scope for the local demo | Not built |

## Sprint plan template
Copy one block per sprint.

### Sprint __ (dates: ____ to ____)
- **Goal:**
- **Stories committed:**
- **Stories done:**
- **Demo notes (what was shown, to whom):**
- **Tests added or run:**
- **Stakeholder feedback:**

#### Retrospective
| Keep doing | Stop doing | Try next |
| --- | --- | --- |
| | | |

## Ceremonies checklist
- [ ] Sprint planning notes for every sprint
- [ ] Daily check-in notes (a line each is enough)
- [ ] Sprint review with a screenshot or screen recording
- [ ] Retrospective with at least one concrete change carried into the next sprint
- [ ] Backlog re-ordered after stakeholder feedback (record what moved and why)

## Where the git history helps
Each sprint's work can be shown with `git log --since="<start>" --until="<end>" --oneline`. Commit at the end of every sprint at least.
