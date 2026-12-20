import { beforeEach, describe, expect, it } from 'vitest';
import { call, fresh, freeSlot } from './helpers';
import { S } from '../state';

describe('bookings report (CSV)', () => {
  beforeEach(() => fresh('admin'));

  it('exports the admin facility bookings with a header, quoted cells and an audit entry', async () => {
    const r = await call('GET', '/api/admin/bookings.csv?facilityId=f-arena');
    expect(r.status).toBe(200);
    const [head, ...rows] = (r.data as string).split('\r\n');
    expect(head).toBe('reference,facility,court,sport,date,start,end,minutes,status,source,price_mvr,player,created_at');
    expect(rows.length).toBeGreaterThan(50);
    expect(rows.every((l) => l.startsWith('CP-'))).toBe(true);
    expect(rows.every((l) => l.includes('Hulhumalé Futsal Arena'))).toBe(true);
    expect((await call('GET', '/api/admin/audit?limit=5')).data.entries.some((e: { event: string }) => e.event === 'REPORT_EXPORTED')).toBe(true);
  });

  it('limits the report to the requested dates', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const r = await call('GET', `/api/admin/bookings.csv?facilityId=f-arena&from=${today}&to=${today}`);
    const dates = new Set((r.data as string).split('\r\n').slice(1).map((l) => l.split(',')[4]));
    expect([...dates].every((d) => d === today)).toBe(true);
  });
});

describe('notification outbox (simulated)', () => {
  beforeEach(() => fresh('player'));

  it('queues an email and a text on booking, plus a scheduled reminder', async () => {
    const { slot } = await freeSlot('c-arena-1', 4);
    expect((await call('POST', '/api/bookings', { courtId: 'c-arena-1', start: slot.start, durationMinutes: 60 })).status).toBe(201);
    const n = (await call('GET', '/api/notifications')).data;
    expect(n.simulated).toBe(true);
    const kinds = n.notifications.map((x: { channel: string; kind: string; status: string }) => `${x.kind}:${x.channel}:${x.status}`);
    expect(kinds).toContain('BOOKING_CONFIRMED:email:sent');
    expect(kinds).toContain('BOOKING_CONFIRMED:sms:sent');
    expect(kinds).toContain('BOOKING_REMINDER:email:scheduled');
    expect(n.notifications.find((x: { kind: string }) => x.kind === 'BOOKING_REMINDER').sendAt).toBeTruthy();
  });

  it('queues a cancellation notice and only shows a player their own messages', async () => {
    const { slot } = await freeSlot('c-arena-1', 4);
    const b = (await call('POST', '/api/bookings', { courtId: 'c-arena-1', start: slot.start, durationMinutes: 60 })).data.booking;
    await call('POST', `/api/bookings/${b.id}/cancel`);
    const mine = (await call('GET', '/api/notifications')).data.notifications;
    expect(mine.some((x: { kind: string }) => x.kind === 'BOOKING_CANCELLED')).toBe(true);
    await call('POST', '/api/auth/login', { email: 'admin@courtpulse.mv' });
    expect((await call('GET', '/api/notifications')).data.notifications).toHaveLength(0);
  });

  it('is cleared by Reset', async () => {
    const { slot } = await freeSlot('c-arena-1', 4);
    await call('POST', '/api/bookings', { courtId: 'c-arena-1', start: slot.start, durationMinutes: 60 });
    expect(S.notices.length).toBeGreaterThan(0);
    await fresh('player');
    expect(S.notices).toHaveLength(0);
  });
});

describe('accounts', () => {
  beforeEach(() => fresh('player'));

  it('registers, signs in as the new player and starts with no booking history', async () => {
    const r = await call('POST', '/api/auth/register', { name: 'New Player', email: 'new.player@example.com', password: 'Passw0rdOK' });
    expect(r.status).toBe(201);
    const me = (await call('GET', '/api/auth/me')).data.user;
    expect(me).toMatchObject({ name: 'New Player', email: 'new.player@example.com', role: 'USER', completedCount: 0 });
    expect((await call('GET', '/api/bookings')).data.bookings).toHaveLength(0);
    expect((await call('GET', '/api/notifications')).data.notifications.some((n: { kind: string }) => n.kind === 'WELCOME')).toBe(true);
  });
});

describe('preferences', () => {
  beforeEach(() => fresh('player'));

  it('saves them and ranks a preferred-sport court higher with a reason', async () => {
    const d = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    const q = `/api/recommendations?date=${d}&time=19:00&duration=60`;
    const before = (await call('GET', q)).data.results.find((x: { sport: string }) => x.sport === 'BADMINTON');
    expect((await call('PUT', '/api/preferences', { sport: 'BADMINTON', window: 'evening', maxPrice: 600 })).status).toBe(200);
    expect((await call('GET', '/api/preferences')).data.preferences).toEqual({ sport: 'BADMINTON', window: 'evening', maxPrice: 600 });
    const after = (await call('GET', q)).data.results.find((x: { courtId: string }) => x.courtId === before.courtId);
    expect(after.score).toBeGreaterThan(before.score);
    expect(after.reasons).toContain('Your preferred sport');
  });
});

describe('backfill metric', () => {
  it('reports cancelled slots, waitlist offers and recoveries for the facility', async () => {
    await fresh('admin');
    const k = (await call('GET', '/api/admin/kpis?facilityId=f-arena')).data;
    expect(k.backfill).toEqual(expect.objectContaining({ cancelled: expect.any(Number), offered: expect.any(Number), recovered: expect.any(Number), recoveredPct: expect.any(Number) }));
    expect(k.backfill.recoveredPct).toBeLessThanOrEqual(100);
  });
});
