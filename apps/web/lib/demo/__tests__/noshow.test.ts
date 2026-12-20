import { beforeEach, describe, expect, it } from 'vitest';
import { call, fresh } from './helpers';
import { ME, S, pushB, index, uid, ref } from '../state';
import { PLAYERS } from '../catalog';
import { priority } from '../waitlist';
import { GRACE_MIN, sweepNoShows } from '../noshow';

const MIN = 60_000;
/** A confirmed booking that started `minutesAgo` minutes ago for the given player. */
function booking(userId: string, minutesAgo: number, courtId = 'c-arena-1', id = uid()) {
  const start = Date.now() - minutesAgo * MIN;
  const b = pushB({ id, ref: ref(), courtId, userId, start, end: start + 60 * MIN, status: 'CONFIRMED', source: 'DIRECT', price: 450, holdExpiresAt: null, checkedInAt: null, createdAt: start - 86_400_000 });
  index(b);
  return b;
}

describe('no-show sweep', () => {
  beforeEach(() => fresh('player'));

  it(`marks a booking as a no-show once ${GRACE_MIN} minutes have passed without a check-in`, () => {
    const b = booking('p1', GRACE_MIN + 5);
    const before = PLAYERS.find((p) => p.id === 'p1')!.noShows;
    expect(sweepNoShows()).toBeGreaterThanOrEqual(1);
    expect(b.status).toBe('NO_SHOW');
    expect(PLAYERS.find((p) => p.id === 'p1')!.noShows).toBe(before + 1);
    const entry = S.audit.find((a) => a.bookingId === b.id && a.event === 'STATUS_NO_SHOW');
    expect(entry).toMatchObject({ actorType: 'worker', payload: { from: 'CONFIRMED', to: 'NO_SHOW' } });
  });

  it('leaves a booking alone while the check-in window is still open', () => {
    const inWindow = booking('p2', GRACE_MIN - 5);
    const upcoming = booking('p3', -120);
    sweepNoShows();
    expect(inWindow.status).toBe('CONFIRMED');
    expect(upcoming.status).toBe('CONFIRMED');
  });

  it('never touches a checked-in booking, and never marks the same booking twice', () => {
    const done = booking('p4', 90);
    done.status = 'CHECKED_IN';
    const late = booking('p5', 90);
    sweepNoShows();
    const count = PLAYERS.find((p) => p.id === 'p5')!.noShows;
    sweepNoShows();
    expect(done.status).toBe('CHECKED_IN');
    expect(late.status).toBe('NO_SHOW');
    expect(PLAYERS.find((p) => p.id === 'p5')!.noShows).toBe(count);
  });

  it('skips the demo fixtures so the sample QR pass stays usable', () => {
    const fixture = booking('me', GRACE_MIN + 30, 'c-arena-2', 'b-demo-now-test');
    sweepNoShows();
    expect(fixture.status).toBe('CONFIRMED');
  });

  it('runs before ordinary API calls, like a scheduled job would', async () => {
    const b = booking('p6', 60);
    await call('GET', '/api/courts');
    expect(b.status).toBe('NO_SHOW');
  });

  it('keeps the audit chain intact', async () => {
    booking('p7', 60);
    sweepNoShows();
    await call('POST', '/api/auth/login', { email: 'admin@courtpulse.mv' });
    expect((await call('GET', '/api/admin/audit/verify')).data.intact).toBe(true);
  });
});

describe('consequences for the player', () => {
  beforeEach(() => fresh('player'));

  it('counts against a signed-in player, tells them, and lowers their waitlist priority', async () => {
    const before = priority({ joinedAt: Date.now() }, { completed: ME.completed, noShows: ME.noShows }, 0.5).score;
    booking(ME.id, 40);
    sweepNoShows();
    const me = (await call('GET', '/api/auth/me')).data.user;
    expect(me.noShowCount).toBe(1);
    const after = priority({ joinedAt: Date.now() }, { completed: ME.completed, noShows: ME.noShows }, 0.5).score;
    expect(after).toBeLessThan(before);
    const outbox = (await call('GET', '/api/notifications')).data.notifications;
    expect(outbox.some((n: { kind: string }) => n.kind === 'BOOKING_NO_SHOW')).toBe(true);
  });

  it('keeps the record after signing out and back in', async () => {
    booking(ME.id, 40);
    sweepNoShows();
    await call('POST', '/api/auth/logout');
    await call('POST', '/api/auth/login', { email: 'player@courtpulse.mv' });
    expect((await call('GET', '/api/auth/me')).data.user.noShowCount).toBe(1);
  });

  it('counts a completed session when a player is checked in', async () => {
    const b = booking('p8', 0);
    const done = PLAYERS.find((p) => p.id === 'p8')!.completed;
    await call('POST', '/api/auth/login', { email: 'admin@courtpulse.mv' });
    expect((await call('POST', '/api/admin/checkin/scan', { ref: b.ref })).status).toBe(200);
    expect(PLAYERS.find((p) => p.id === 'p8')!.completed).toBe(done + 1);
  });
});

describe('the admin numbers', () => {
  it('include a new no-show in the no-show rate', async () => {
    await fresh('admin');
    const before = (await call('GET', '/api/admin/kpis?facilityId=f-arena')).data.noShowRatePct;
    for (let i = 0; i < 12; i++) booking(`p${i + 10}`, 40 + i, 'c-arena-1', uid());
    // the 12 bookings are spread over the same court at the same time, so move them apart
    S.bookings.slice(-12).forEach((b, i) => {
      b.start -= i * 60 * MIN;
      b.end -= i * 60 * MIN;
    });
    sweepNoShows();
    const after = (await call('GET', '/api/admin/kpis?facilityId=f-arena')).data.noShowRatePct;
    expect(after).toBeGreaterThan(before);
  });
});
