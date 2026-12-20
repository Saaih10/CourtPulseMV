# Dhivehi translation backlog

The Dhivehi (ދިވެހި) interface is a **preview**. The strings in `apps/web/lib/i18n.tsx` have not been reviewed by a native speaker, and anything missing falls back to English. I did not add machine translations for the strings below, because a wrong word in a booking screen is worse than an English one.

Please have a native speaker review the existing strings and translate these new ones, then add them to `apps/web/lib/i18n.tsx`.

## Added in this round (currently shown in English)

| Where | English |
| --- | --- |
| Top bar | Live · Connecting… · Reconnecting… |
| Discover | Ranked by match score · Basic ranking (match scoring is unavailable) · Best match · Filters · slots left · Your preferred sport · Within your budget |
| Court drawer | earlier times have passed · Hide times that have passed · No time selected |
| Navigation | Manage · Book courts · Operations hub (label exists; check wording) |
| Sign in | Sign in · Create account · Full name · Email · Password · Or try a sample role |
| Settings | Your preferences · Favourite sport · Usual time of day · Budget per hour (MVR, optional) · Save preferences · Notifications outbox · Simulated: nothing is sent |
| Persistence and no-shows | Accounts and bookings are saved in this browser for the rest of the day, or until you press Reset · Sample data only. Everything runs and is saved in this browser. Press Reset in the demo bar to start over · A booking was marked as a no-show · You did not check in on time. No-shows lower your waitlist priority. |
| Admin | Export bookings (CSV) · Cancelled slots recovered (30 days) · offered to the waitlist |

## How to check
1. Switch the language with the globe button in the top bar.
2. Walk through Discover, a court, Settings and the admin hub.
3. Anything still in English is missing from `i18n.tsx`.
4. Check right-to-left layout on the sign-in form, the slot grid and the outbox.
