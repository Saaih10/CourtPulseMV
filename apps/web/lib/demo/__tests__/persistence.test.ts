import { describe, expect, it } from 'vitest';
import { call, fresh, freeSlot } from './helpers';
import { ACCOUNTS, S } from '../state';
import { COURTS, FAC } from '../catalog';
import { exportState, importState, isUsable, MAX_AGE_HOURS } from '../snapshot';
import { resetDemo } from '../index';

/** What a reload does: write the state out as text, wipe memory, read it back. */
const reload = () => {
  const saved = JSON.parse(JSON.stringify(exportState()));
  resetDemo();
  S.session = null;
  for (const email of Object.keys(ACCOUNTS)) if (!['player@courtpulse.mv', 'admin@courtpulse.mv', 'admin.male@courtpulse.mv', 'super@courtpulse.mv'].includes(email)) delete ACCOUNTS[email];
  S.creds.clear();
  S.prefs.clear();
  importState(saved);
};

describe('saving and restoring the demo', () => {
  it('keeps an account, its password, bookings, preferences and outbox across a reload', async () => {
    await fresh('player');
    await call('POST', '/api/auth/register', { name: 'Reload Tester', email: 'reload@example.test', password: 'Sup3rSecret99' });
    const { slot } = await freeSlot('c-arena-1', 4);
    const booked = (await call('POST', '/api/bookings', { courtId: 'c-arena-1', start: slot.start, durationMinutes: 60 })).data.booking;
    await call('PUT', '/api/preferences', { sport: 'BADMINTON', window: 'evening', maxPrice: 500 });
    const bookingsBefore = S.bookings.length;

    reload();

    expect(S.bookings.length).toBe(bookingsBefore);
    expect(S.bookings.some((b) => b.id === booked.id)).toBe(true);
    expect((await call('GET', '/api/auth/me')).data.user).toMatchObject({ email: 'reload@example.test', name: 'Reload Tester' });
    expect((await call('GET', '/api/preferences')).data.preferences).toEqual({ sport: 'BADMINTON', window: 'evening', maxPrice: 500 });
    const kinds = (await call('GET', '/api/notifications')).data.notifications.map((n: { kind: string }) => n.kind);
    expect(kinds).toEqual(expect.arrayContaining(['WELCOME', 'BOOKING_CONFIRMED']));
    // the password still works after the reload, and a wrong one still does not
    await call('POST', '/api/auth/logout');
    expect((await call('POST', '/api/auth/login', { email: 'reload@example.test', password: 'wrong-guess-1' })).status).toBe(401);
    expect((await call('POST', '/api/auth/login', { email: 'reload@example.test', password: 'Sup3rSecret99' })).status).toBe(200);
  });

  it('still refuses a double booking after a reload (the slot index is rebuilt)', async () => {
    await fresh('player');
    const { slot } = await freeSlot('c-arena-2', 5);
    await call('POST', '/api/bookings', { courtId: 'c-arena-2', start: slot.start, durationMinutes: 60 });
    reload();
    await call('POST', '/api/auth/login', { email: 'player@courtpulse.mv' });
    const again = await call('POST', '/api/bookings', { courtId: 'c-arena-2', start: slot.start, durationMinutes: 60 });
    expect(again.status).toBe(409);
    expect(again.data.error.code).toBe('SLOT_CONFLICT');
  });

  it('keeps the audit log tamper-evident: the chain verifies after a reload', async () => {
    await fresh('admin');
    await call('GET', '/api/admin/bookings.csv?facilityId=f-arena');
    reload();
    await call('POST', '/api/auth/login', { email: 'admin@courtpulse.mv' });
    const v = (await call('GET', '/api/admin/audit/verify')).data;
    expect(v.intact).toBe(true);
    expect(v.entries).toBe(S.audit.length);
  });

  it('keeps catalogue changes and the show-up record', async () => {
    await fresh('admin');
    const r = await call('POST', '/api/admin/courts', { facilityId: 'f-arena', name: 'Court 5', sport: 'FUTSAL', surface: 'indoor-synthetic', indoor: true, baseRateMvr: 480, opens: 420, closes: 1380 });
    expect(r.status).toBe(201);
    const courts = COURTS.length;
    S.stats.set('u-test', { completed: 3, noShows: 2 });
    reload();
    expect(COURTS.length).toBe(courts);
    expect(FAC.length).toBeGreaterThan(0);
    expect(COURTS.some((c) => c.name === 'Court 5' && c.facilityId === 'f-arena')).toBe(true);
    expect(S.stats.get('u-test')).toEqual({ completed: 3, noShows: 2 });
  });
});

describe('when a saved copy is used', () => {
  const now = Date.parse('2026-12-20T12:00:00Z');
  const snap = (savedAt: number) => ({ ...exportState(), savedAt });

  it('uses one saved earlier the same day', () => {
    expect(isUsable(snap(now - 2 * 3_600_000), now)).toBe(true);
  });
  it('ignores one older than the age limit', () => {
    expect(isUsable(snap(now - (MAX_AGE_HOURS + 1) * 3_600_000), now)).toBe(false);
  });
  it('ignores one from a previous day, because the sample data is built around "now"', () => {
    expect(isUsable(snap(now - 20 * 3_600_000), now)).toBe(false);
  });
  it('ignores nothing-saved and unknown formats', () => {
    expect(isUsable(null, now)).toBe(false);
    expect(isUsable({ ...snap(now), v: 2 } as never, now)).toBe(false);
  });
});
