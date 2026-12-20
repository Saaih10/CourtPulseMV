# Security checklist (OWASP Top 10 themes)

Scope: the real stack (Fastify API, PostgreSQL, Redis, Python service). Each "tested" row points at an automated test. The in-browser demo build is not covered here: it has no server.

| # | Theme | Status | What the system does | Evidence |
| --- | --- | --- | --- | --- |
| A01 | Broken access control | Tested | Every admin route checks the role and the admin's region; a player cannot open or cancel another player's booking or pass; signed-out callers get 401; a disabled account loses access on its next request | `admin.test.ts`, `core.test.ts` |
| A02 | Cryptographic failures | Mostly | Passwords: Argon2id. Sessions: signed JWT. QR passes: HMAC-SHA256 with a server-side secret, compared in constant time. **Gap:** secrets come from environment variables; the development defaults must be replaced for any real deployment (the API warns) | `core.test.ts`, `qr.ts` |
| A03 | Injection | Tested | All SQL uses parameters. Input is validated (names, emails, dates, prices, sport, windows). Malformed bodies return 4xx. CSV export prefixes `= + - @` against formula injection. React escapes output | `core.test.ts`, `admin.test.ts` |
| A04 | Insecure design | Addressed | The overlap rule lives in the database (exclusion constraint), so no application bug or race can double-book. A player's 6-booking cap is serialised with an advisory lock. Holds, replays and idempotency are enforced with primary keys or Redis locks | `core.test.ts` |
| A05 | Security misconfiguration | Partly | CORS limited to one origin; cookies `HttpOnly` and `SameSite=Lax` (`Secure` with `COOKIE_SECURE=1`); nginx sets CSP, `X-Frame-Options`, `nosniff`. 500 errors never leak internals. **Gap:** run behind TLS and set `COOKIE_SECURE=1` for any real deployment | `server.ts`, `apps/web/nginx.conf` |
| A06 | Vulnerable components | Manual | Versions are locked in `pnpm-lock.yaml` and `requirements.txt`. Run `pnpm audit` and `pip-audit` before submitting and record the result | |
| A07 | Authentication failures | Tested | One error for unknown email and wrong password; 5 failures lock the account for 5 minutes; password rules; per-IP rate limits on sign-in and registration. **Gap:** no multi-factor sign-in | `core.test.ts` |
| A08 | Software and data integrity | Tested | The audit log is append-only (a trigger refuses edits) and hash-chained per court; a forced edit by a database owner is still detected by verification. QR passes cannot be tampered with or replayed | `admin.test.ts` |
| A09 | Logging and monitoring | Partly | Every booking, cancellation, check-in, rejected scan, report export and price decision is audit-logged with the actor. **Gap:** no alerting or log shipping | `admin.test.ts` |
| A10 | Server-side request forgery | Addressed | The API only calls the fixed analytics URL from configuration; user input never selects a URL | `domain/recommend.ts`, `domain/forecast.ts` |

## Known limits to state in the report
1. **One-click sample roles** (`DEMO_ONE_CLICK=1`, the local default) sign in without a password. They are for the local demo only. With `DEMO_ONE_CLICK=0` the sample accounts need `SAMPLE_PASSWORD`.
2. **Development secrets** ship as defaults so the stack starts with one command. Never deploy with them.
3. **No independent penetration test** was done. These are developer-written checks.
4. **Timing:** the unknown-email path does a dummy hash to reduce account-discovery by timing, but this was not measured.
5. **CSRF:** protection relies on `SameSite=Lax` cookies and JSON-only bodies; there is no CSRF token.

## Re-run
```
pnpm api:test                                   # includes the access-control, auth, QR and audit checks
docker compose run --rm analytics pytest -q
```
