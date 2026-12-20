# Security checklist (OWASP Top 10 themes)

Scope: the CourtPulse MV local demo. Its backend runs in the browser against sample data, so some server-side risks (network, database, hosting) do not exist yet and are listed as **not applicable** rather than passed. Every "tested" row points at an automated test you can run with `pnpm test`.

| # | Theme | Status | What the system does | Evidence |
| --- | --- | --- | --- | --- |
| A01 | Broken access control | Tested | Every admin route checks the role; regional admins are limited to their region; a player cannot cancel or open another player's booking. Signed-out callers get 401. | `security.test.ts` > access control |
| A02 | Cryptographic failures | Partly | Passwords are stored as salted SHA-256 hashes (never plain). QR passes are signed. **Gap:** the QR signing key is a constant in the client code, and SHA-256 is not a slow password hash. | `security.test.ts` > authentication, QR |
| A03 | Injection | Tested | All input is validated (names, emails, dates, prices, sport, time window). Malformed booking or waitlist requests return 4xx, not a crash. CSV exports prefix `= + - @` so spreadsheets do not run cell contents as formulas. React escapes text, so a name such as `<img onerror=...>` renders as text. There is no SQL layer. | `security.test.ts` > input validation |
| A04 | Insecure design | Addressed | Booking conflicts are decided in one place (`createBooking`) for online, walk-in, phone and simulated bookings. QR passes expire in 2 minutes and are single use. | `api.test.ts`, `evidence.test.ts` |
| A05 | Security misconfiguration | Not applicable locally | No server, ports or cloud settings. **For a real deployment:** set security headers, a content security policy and TLS. | n/a |
| A06 | Vulnerable components | Manual | Dependencies are pinned by `pnpm-lock.yaml`. Run `pnpm audit` before submitting and note the result. | `pnpm audit` |
| A07 | Authentication failures | Tested | Generic error for wrong password and unknown email (no account discovery); lock-out after 5 failed attempts for 5 minutes; password rules (8+ characters, a letter and a number). **Gap:** no multi-factor sign-in, and sessions are not real cookies. | `security.test.ts` > authentication |
| A08 | Software and data integrity | Tested | The audit log is a hash chain per court; editing any entry is detected by Verify. Scanning a tampered, forged or replayed QR pass is rejected and logged. | `security.test.ts` > QR, tamper evidence |
| A09 | Logging and monitoring | Partly | Every booking, cancellation, check-in, rejected scan, report export and price decision is written to the audit log with the actor. **Gap:** no alerting. | `security.test.ts`, `features.test.ts` |
| A10 | Server-side request forgery | Not applicable | The demo makes no server-side requests. The Google Calendar link is built from the booking and opened by the user's browser. | n/a |

## Known limits to state in the report
1. **Accounts live in the browser only.** They are saved in this browser's IndexedDB for the rest of the day (password hashes included) and are never sent anywhere. Anyone with access to the browser profile can read them, so a real deployment keeps them on a server.
2. **The demo password** for the built-in sample accounts is blank on purpose (one-click roles), and `demo1234` also works. Never describe these as secure accounts.
3. **The QR key is public** in the client bundle. A real deployment keeps it on the server.
4. **No rate limiting** beyond the sign-in lock-out.
5. **No penetration test** has been performed. The tests above are checks written by the developer, not an independent review.

## How to re-run the checks
```
pnpm test            # includes security.test.ts
pnpm audit           # dependency advisories
```
