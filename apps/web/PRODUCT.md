# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
- **Players** in Malé and Hulhumalé, Maldives, who want to find and book a futsal, badminton or turf football court, join a waitlist for a full slot, and show a QR pass at the desk. Most likely on phones (inferred from the responsive and PWA work; not confirmed).
- **Facility admins** (one per region: Hulhumalé, Malé) who run occupancy, forecasts, pricing, check-in and their facilities and courts.
- **Super admin** who oversees both regions.
- **Current evaluators:** college course graders assessing the demo as a digital systems project.

## Product Purpose
CourtPulse MV is court booking and analytics for futsal, badminton and turf football in Malé and Hulhumalé. Players book slots (payment at the desk in MVR, no online payment); admins see demand, forecasts and advisory pricing. Success for now: a grader can pick a role, complete the guided tour and see the system's rules working.

## Positioning
Four things set it apart from a plain booking app:
- Demand forecasting with a visible backtest, plus advisory pricing.
- A fair, priority-scored waitlist with 15-minute live offers that cascade.
- Local fit: MVR, pay at the desk, Friday prayer closure, Dhivehi preview with right-to-left layout.
- A tamper-evident, hash-chained audit log and signed single-use QR check-in.

## Operating Context
Runs entirely in the browser on pre-seeded sample data (7 fictional facilities, 20 courts, ~80 players). No server or database. Reloading resets everything. Shipped as one self-contained `index.html` (PWA-capable). A demo bar and role-specific guided tour drive evaluation.

## Capabilities and Constraints
- Roles: Player, Facility admin (per region), Super admin.
- Slots on an hourly grid from 07:00, 60/90 minute durations, 14-day booking horizon, max 6 upcoming bookings per player.
- Friday 11:30–13:30 prayer closure; Maldives time (UTC+5).
- Languages: English and a Dhivehi preview (not reviewed by a native speaker).
- Accessibility already built: keyboard navigation in slot grid and heat map, skip link, focus, non-colour cues, reduced motion.
- Responsive: bottom tab bar under 768px, icon rail 768–1399px, expanded rail above.
- No design constraints were locked by the user.

## Brand Commitments
Name "CourtPulse MV". No other binding brand commitments were stated.

## Evidence on Hand
Screenshots at `docs/screenshots/` (discover at mobile, tablet, desktop; admin desktop) and `docs/walkthrough.gif`. All data is fictional sample data.

## Product Principles
- Show the rules working: conflicts, holds, audit and forecasts are visible, not hidden.
- Local context first: MVR, prayer closures and Dhivehi are core, not extras.
- A closed hour must never read as an empty one; state is never colour alone.
- One clear primary action per screen.

## Accessibility & Inclusion
Right-to-left support for Dhivehi, keyboard operability, reduced-motion support and non-colour state cues are existing commitments to preserve.
