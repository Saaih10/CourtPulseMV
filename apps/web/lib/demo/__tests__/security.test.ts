import { beforeEach, describe, expect, it } from 'vitest';
import { call, fresh, freeSlot, signIn } from './helpers';
import { S } from '../state';
import { createBooking } from '../bookings';

/**
 * Security checks, grouped the way docs/SECURITY_CHECKLIST.md is (OWASP Top 10 themes).
 * They run against the in-browser API, which applies the same rules a server would.
 */
describe('access control (A01)', () => {
  beforeEach(() => fresh('player'));

  it('refuses every admin endpoint to a player with 403', async () => {
    const paths = ['/api/admin/kpis', '/api/admin/heatmap', '/api/admin/forecast', '/api/admin/pricing', '/api/admin/audit', '/api/admin/catalog', '/api/admin/bookings.csv'];
    for (const p of paths) expect((await call('GET', p)).status, p).toBe(403);
    expect((await call('POST', '/api/admin/walk-in', {})).status).toBe(403);
    expect((await call('POST', '/api/admin/checkin/scan', { ref: 'CP-AAA-AAAA' })).status).toBe(403);
  });

  it('refuses signed-out callers with 401', async () => {
    await call('POST', '/api/auth/logout');
    for (const p of ['/api/bookings', '/api/waitlist', '/api/admin/kpis', '/api/notifications', '/api/preferences']) expect((await call('GET', p)).status, p).toBe(401);
  });

  it("does not let a player read or change another player's booking", async () => {
    const other = S.bookings.find((b) => b.userId !== 'me' && b.status === 'CONFIRMED' && b.start > Date.now());
    expect(other).toBeTruthy();
    expect((await call('POST', `/api/bookings/${other!.id}/cancel`)).status).toBe(404);
    expect((await call('GET', `/api/bookings/${other!.id}/qr`)).status).toBe(409);
    expect(other!.status).toBe('CONFIRMED');
  });

  it("keeps a regional admin out of the other region's facilities", async () => {
    await call('POST', '/api/auth/login', { email: 'admin.male@courtpulse.mv' });
    expect((await call('GET', '/api/admin/kpis?facilityId=f-arena')).status).toBe(403);
    expect((await call('GET', '/api/admin/bookings.csv?facilityId=f-arena')).status).toBe(403);
  });
});

describe('authentication (A07)', () => {
  beforeEach(() => fresh('player'));

  it('stores only a salted hash of a new password', async () => {
    const r = await call('POST', '/api/auth/register', { name: 'Test Player', email: 'test.player@example.com', password: 'Sup3rSecret99' });
    expect(r.status).toBe(201);
    const cred = S.creds.get('test.player@example.com')!;
    expect(cred.hash).not.toContain('Sup3rSecret99');
    expect(cred.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify([...S.creds])).not.toContain('Sup3rSecret99');
  });

  it('rejects weak passwords, bad emails and duplicate accounts', async () => {
    expect((await call('POST', '/api/auth/register', { name: 'A B', email: 'a@b.co', password: 'short1' })).data.error.code).toBe('PASSWORD_WEAK');
    expect((await call('POST', '/api/auth/register', { name: 'A B', email: 'a@b.co', password: 'onlyletters' })).data.error.code).toBe('PASSWORD_WEAK');
    expect((await call('POST', '/api/auth/register', { name: 'A B', email: 'not-an-email', password: 'Passw0rdOK' })).data.error.code).toBe('EMAIL_INVALID');
    expect((await call('POST', '/api/auth/register', { name: '', email: 'a@b.co', password: 'Passw0rdOK' })).data.error.code).toBe('NAME_INVALID');
    expect((await call('POST', '/api/auth/register', { name: 'A B', email: 'player@courtpulse.mv', password: 'Passw0rdOK' })).data.error.code).toBe('EMAIL_TAKEN');
  });

  it('needs the password for a created account, with one error for unknown and wrong', async () => {
    await call('POST', '/api/auth/register', { name: 'Test Player', email: 'tp@example.com', password: 'Sup3rSecret99' });
    await call('POST', '/api/auth/logout');
    const noPw = await call('POST', '/api/auth/login', { email: 'tp@example.com' });
    const wrong = await call('POST', '/api/auth/login', { email: 'tp@example.com', password: 'nope-nope-1' });
    const unknown = await call('POST', '/api/auth/login', { email: 'nobody@example.com', password: 'whatever1' });
    expect([noPw.status, wrong.status, unknown.status]).toEqual([401, 401, 401]);
    expect(wrong.data.error.message).toBe(unknown.data.error.message);
    expect((await call('POST', '/api/auth/login', { email: 'tp@example.com', password: 'Sup3rSecret99' })).status).toBe(200);
  });

  it('locks sign-in after 5 wrong passwords, even when the sixth is right', async () => {
    await call('POST', '/api/auth/register', { name: 'Test Player', email: 'lock@example.com', password: 'Sup3rSecret99' });
    await call('POST', '/api/auth/logout');
    for (let i = 0; i < 5; i++) expect((await call('POST', '/api/auth/login', { email: 'lock@example.com', password: `wrong-guess-${i}` })).status).toBe(401);
    const locked = await call('POST', '/api/auth/login', { email: 'lock@example.com', password: 'Sup3rSecret99' });
    expect(locked.status).toBe(429);
    expect(locked.data.error.code).toBe('TOO_MANY_ATTEMPTS');
  });

  it('keeps the sample accounts on one-click sign-in but rejects a wrong password if one is given', async () => {
    expect((await call('POST', '/api/auth/login', { email: 'player@courtpulse.mv' })).status).toBe(200);
    expect((await call('POST', '/api/auth/login', { email: 'player@courtpulse.mv', password: 'wrong-pass-1' })).status).toBe(401);
  });
});

describe('input validation (A03)', () => {
  beforeEach(() => fresh('player'));

  it('answers malformed booking requests with 4xx, never a crash', async () => {
    const bad: Record<string, unknown>[] = [{}, { courtId: 'c-arena-1' }, { courtId: 'c-arena-1', start: 'not-a-date' }, { courtId: 'nope', start: new Date(Date.now() + 86_400_000).toISOString() }, { courtId: { $ne: 1 }, start: 5 }, { courtId: 'c-arena-1', start: null }];
    for (const b of bad) {
      const r = await call('POST', '/api/bookings', b);
      expect(r.status, JSON.stringify(b)).toBeGreaterThanOrEqual(400);
      expect(r.status, JSON.stringify(b)).toBeLessThan(500);
    }
  });

  it('answers malformed waitlist, preference and report requests with 4xx', async () => {
    expect((await call('POST', '/api/waitlist', { courtId: 'nope', start: new Date(Date.now() + 86_400_000).toISOString() })).status).toBeLessThan(500);
    expect((await call('POST', '/api/waitlist', {})).status).toBeLessThan(500);
    expect((await call('PUT', '/api/preferences', { sport: 'CRICKET' })).status).toBe(400);
    expect((await call('PUT', '/api/preferences', { window: 'midnight' })).status).toBe(400);
    expect((await call('PUT', '/api/preferences', { maxPrice: 5 })).status).toBe(400);
    await signIn('admin');
    expect((await call('GET', '/api/admin/bookings.csv?from=2026-12-31&to=2026-01-01')).status).toBe(400);
  });

  it('neutralises spreadsheet formulas in the CSV report', async () => {
    await signIn('admin');
    const { slot } = await freeSlot('c-arena-1', 4);
    createBooking({ userId: 'me', actor: { type: 'admin', name: 'Test' }, courtId: 'c-arena-1', start: Date.parse(slot.start), durationMinutes: 60, source: 'WALK_IN', guestName: '=HYPERLINK("http://evil.example","click")' });
    const csv = (await call('GET', '/api/admin/bookings.csv?facilityId=f-arena')).data as string;
    expect(csv).toContain(`"'=HYPERLINK(""http://evil.example"",""click"")"`);
    expect(csv).not.toMatch(/(^|,)=HYPERLINK/m);
  });
});

describe('QR pass integrity (A02, A08)', () => {
  beforeEach(() => fresh('admin'));

  it('rejects tampered, malformed, forged and replayed passes', async () => {
    const sp = (await call('POST', '/api/admin/demo/sample-pass')).data;
    const [v, body, sig] = sp.token.split('.');
    const scan = (token: string) => call('POST', '/api/admin/checkin/scan', { token });
    expect((await scan(`${v}.${body}.${'0'.repeat(sig.length)}`)).data.error.code).toBe('BAD_SIGNATURE');
    expect((await scan(`${v}.${body.slice(0, -2)}AA.${sig}`)).data.error.code).toBe('BAD_SIGNATURE');
    expect((await scan('garbage')).data.error.code).toBe('MALFORMED');
    expect((await scan('')).data.error.code).toBe('MALFORMED');
    expect((await scan(sp.token)).status).toBe(200);
    expect((await scan(sp.token)).data.error.code).toBe('REPLAYED');
  });

  it('writes every rejected scan to the audit log and keeps the chain intact', async () => {
    await call('POST', '/api/admin/checkin/scan', { token: 'garbage' });
    await call('POST', '/api/admin/checkin/scan', { ref: 'CP-ZZZ-ZZZZ' });
    const audit = (await call('GET', '/api/admin/audit?limit=10')).data.entries;
    expect(audit.filter((a: { event: string }) => a.event === 'CHECKIN_REJECTED').length).toBeGreaterThanOrEqual(2);
    expect((await call('GET', '/api/admin/audit/verify')).data.intact).toBe(true);
  });
});

describe('tamper evidence (A08)', () => {
  it('detects an edited audit entry', async () => {
    await fresh('admin');
    expect((await call('GET', '/api/admin/audit/verify')).data.intact).toBe(true);
    S.audit[Math.floor(S.audit.length / 2)]!.payload = { forged: true };
    const v = (await call('GET', '/api/admin/audit/verify')).data;
    expect(v.intact).toBe(false);
    expect(v.broken.length).toBeGreaterThan(0);
  });
});
