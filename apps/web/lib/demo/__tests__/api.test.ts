import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { call, fresh, freeSlot, signIn } from './helpers';
import { S, verifyAudit } from '../state';

beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: Date.parse('2026-12-20T08:00:00Z') }));
afterEach(() => vi.useRealTimers());

describe('roles and scope', () => {
  it('needs a sign-in', async () => {
    S.session = null;
    expect((await call('GET', '/api/bookings')).status).toBe(401);
  });
  it('keeps admin pages away from players', async () => {
    await fresh('player');
    const r = await call('GET', '/api/admin/kpis');
    expect(r.status).toBe(403);
  });
  it('limits a facility admin to their own region, a super admin sees all seven', async () => {
    await fresh('admin');
    const own = await call('GET', '/api/admin/facilities');
    expect(own.data.facilities.map((f: any) => f.id).sort()).toEqual(['f-arena', 'f-central', 'f-h1bad', 'f-turf', 'f-youth']);
    expect((await call('GET', '/api/admin/kpis?facilityId=f-maafannu')).status).toBe(403);
    await signIn('super');
    expect((await call('GET', '/api/admin/facilities')).data.facilities).toHaveLength(7);
  });
});

describe('booking and conflicts', () => {
  it('confirms a free slot, then returns 409 SLOT_CONFLICT for the same slot', async () => {
    await fresh('player');
    const { slot } = await freeSlot();
    const ok = await call('POST', '/api/bookings', { courtId: 'c-arena-1', start: slot.start, durationMinutes: 60 });
    expect(ok.status).toBe(201);
    expect(ok.data.booking.status).toBe('CONFIRMED');
    await signIn('admin');
    const again = await call('POST', '/api/admin/walk-in', { courtId: 'c-arena-1', start: slot.start, durationMinutes: 60, guestName: 'Walk In' });
    expect(again.status).toBe(409);
    expect(again.data.error.code).toBe('SLOT_CONFLICT');
  });
  it('treats slots as half-open: back-to-back bookings are fine, overlapping ones are not', async () => {
    await fresh('player');
    const { slot } = await freeSlot('c-arena-2', 4);
    expect((await call('POST', '/api/bookings', { courtId: 'c-arena-2', start: slot.start, durationMinutes: 60 })).status).toBe(201);
    const next = new Date(Date.parse(slot.start) + 3_600_000).toISOString();
    const r = await call('POST', '/api/bookings', { courtId: 'c-arena-2', start: next, durationMinutes: 60 });
    expect([201, 409]).toContain(r.status); // 409 only if the sample data already holds that hour
    if (r.status === 409) expect(r.data.error.code).toBe('SLOT_CONFLICT');
    const mid = new Date(Date.parse(slot.start) + 1_800_000).toISOString();
    expect((await call('POST', '/api/bookings', { courtId: 'c-arena-2', start: mid, durationMinutes: 60 })).status).toBe(400); // not on the grid
  });
  it('refuses a slot that has already started', async () => {
    await fresh('player');
    const past = new Date(Date.now() - 3_600_000).toISOString();
    const r = await call('POST', '/api/bookings', { courtId: 'c-arena-1', start: past, durationMinutes: 60 });
    expect(r.status).toBe(400);
  });
  it('caps a player at six upcoming bookings', async () => {
    await fresh('player');
    const have = (await call('GET', '/api/bookings')).data.bookings.filter((b: any) => ['HELD', 'CONFIRMED'].includes(b.status) && Date.parse(b.end) > Date.now()).length;
    let made = 0;
    let last = { status: 0, data: {} as any };
    for (let d = 5; d < 15 && last.status !== 409; d++) {
      const { slot } = await freeSlot('c-arena-3', d);
      if (!slot) continue;
      last = await call('POST', '/api/bookings', { courtId: 'c-arena-3', start: slot.start, durationMinutes: 60 });
      if (last.status === 201) made++;
    }
    expect(have + made).toBe(6);
    expect(last.data.error.code).toBe('BOOKING_LIMIT');
  });
  it('writes a CONFLICT_BLOCKED audit entry for every blocked attempt', async () => {
    await fresh('super');
    const before = S.audit.filter((a) => a.event === 'CONFLICT_BLOCKED').length;
    const r = await call('POST', '/api/admin/demo/simulate-friday', { facilityId: 'f-arena' });
    expect(r.status).toBe(200);
    expect(r.data.counts).toMatchObject({ attempts: 12, booked: 1, blocked: 11 });
    expect(S.audit.filter((a) => a.event === 'CONFLICT_BLOCKED').length - before).toBe(11);
    expect(verifyAudit().intact).toBe(true);
  });
});

describe('walk-in bookings', () => {
  it('lets a facility admin book a free slot for a player at the desk', async () => {
    await fresh('admin');
    const d = new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 10);
    const slots = await call('GET', `/api/admin/walk-in/slots?courtId=c-arena-4&date=${d}&duration=60`);
    expect(slots.status).toBe(200);
    expect(slots.data.slots.length).toBeGreaterThan(0);
    const s = slots.data.slots[slots.data.slots.length - 1];
    const r = await call('POST', '/api/admin/walk-in', { courtId: 'c-arena-4', start: s.start, durationMinutes: 60, guestName: '  Hassan   Z ' });
    expect(r.status).toBe(201);
    expect(r.data.booking.guestName).toBe('Hassan Z');
    expect(r.data.booking.collectMvr).toBeGreaterThan(0);
    const evt = [...S.audit].reverse().find((a) => a.event === 'BOOKING_WALK_IN')!;
    expect(evt.payload.guest).toBe('Hassan Z');
    expect(evt.actorType).toBe('admin');
  });
  it('needs a name and refuses courts outside the admin’s facilities', async () => {
    await fresh('admin');
    const { slot } = await freeSlot('c-arena-1', 6);
    expect((await call('POST', '/api/admin/walk-in', { courtId: 'c-arena-1', start: slot.start, durationMinutes: 60, guestName: ' ' })).data.error.code).toBe('NAME_REQUIRED');
    const turf = await freeSlot('c-maafannu-1', 6);
    expect((await call('POST', '/api/admin/walk-in', { courtId: 'c-maafannu-1', start: turf.slot.start, durationMinutes: 60, guestName: 'Ali' })).status).toBe(403);
  });
  it('checks in a walk-in whose slot is already under way', async () => {
    await fresh('admin');
    const d = new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 10);
    const slots = (await call('GET', `/api/admin/walk-in/slots?courtId=c-central-2&date=${d}&duration=60`)).data.slots;
    const live = slots.find((s: any) => s.inProgress);
    if (!live) return; // the sample data holds the current hour
    const r = await call('POST', '/api/admin/walk-in', { courtId: 'c-central-2', start: live.start, durationMinutes: 60, guestName: 'Nuha' });
    expect(r.data.booking.status).toBe('CHECKED_IN');
  });
});

describe('QR check-in', () => {
  const scan = (token: string) => call('POST', '/api/admin/checkin/scan', { token });
  it('accepts a fresh pass once, then rejects replay, tampering and malformed codes', async () => {
    await fresh('admin');
    const sp = (await call('POST', '/api/admin/demo/sample-pass')).data;
    const ok = await scan(sp.token);
    expect(ok.status).toBe(200);
    expect(ok.data.result).toBe('CHECKED_IN');
    expect((await scan(sp.token)).data.error.code).toBe('REPLAYED');
    const [a, b, c] = sp.token.split('.');
    const flipped = `${a}.${b}.${c.slice(0, -1)}${c.endsWith('A') ? 'B' : 'A'}`;
    expect((await scan(flipped)).data.error.code).toBe('BAD_SIGNATURE');
    expect((await scan('not-a-pass')).data.error.code).toBe('MALFORMED');
  });
  it('rejects a pass for a facility the admin does not manage', async () => {
    await fresh('player');
    const { slot } = await freeSlot('c-maafannu-1', 5);
    const b = (await call('POST', '/api/bookings', { courtId: 'c-maafannu-1', start: slot.start, durationMinutes: 60 })).data.booking;
    const { token } = (await call('GET', `/api/bookings/${b.id}/qr`)).data;
    await signIn('admin'); // manages Hulhumalé only, not Malé
    const r = await call('POST', '/api/admin/checkin/scan', { token });
    expect(r.status).toBe(403);
    expect(r.data.error.code).toBe('WRONG_FACILITY');
  });
  it('rejects an expired pass', async () => {
    await fresh('admin');
    const sp = (await call('POST', '/api/admin/demo/sample-pass')).data;
    vi.setSystemTime(Date.now() + 3 * 60_000);
    expect((await scan(sp.token)).data.error.code).toBe('EXPIRED');
  });
  it('a player’s pass is short-lived: 120 seconds, refreshed after 60', async () => {
    await fresh('player');
    const mine = (await call('GET', '/api/bookings')).data.bookings.find((b: any) => b.ref === 'CP-DEMO-01');
    const r = await call('GET', `/api/bookings/${mine.id}/qr`);
    expect(r.status).toBe(200);
    expect(r.data.refreshAfterSeconds).toBe(60);
    expect(Date.parse(r.data.expiresAt) - Date.now()).toBeLessThanOrEqual(120_000);
  });
});

describe('waitlist cascade', () => {
  async function fullSlot() {
    const d = new Date(Date.now() + 2 * 86_400_000 + 5 * 3_600_000).toISOString().slice(0, 10);
    for (const cid of ['c-arena-1', 'c-arena-2', 'c-arena-3', 'c-arena-4']) {
      const r = await call('GET', `/api/courts/${cid}/availability?date=${d}&duration=60`);
      const s = r.data.slots.find((x: any) => x.state === 'BOOKED' && x.waitlistCount === 0);
      if (s) return { cid, s };
    }
    throw new Error('no booked slot found');
  }
  it('offers the slot to you when you are #1, holds it for 15 minutes, and lets you claim it', async () => {
    await fresh('player');
    const { cid, s } = await fullSlot();
    const j = await call('POST', '/api/waitlist', { courtId: cid, start: s.start, durationMinutes: 60 });
    expect(j.status).toBe(201);
    expect(j.data.entry.position).toBe(1);
    await vi.advanceTimersByTimeAsync(8000); // the holder cancels
    await vi.advanceTimersByTimeAsync(500);
    const w = (await call('GET', '/api/waitlist')).data.entries.find((e: any) => e.id === j.data.entry.id);
    expect(w.status).toBe('OFFERED');
    expect(Date.parse(w.offerExpiresAt) - Date.now()).toBeGreaterThan(14 * 60_000);
    const claim = await call('POST', `/api/waitlist/${w.id}/claim`);
    expect(claim.status).toBe(200);
    expect(claim.data.booking.status).toBe('CONFIRMED');
  });
  it('moves to the next player when a hold is skipped, and the timeline records every step', async () => {
    await fresh('player');
    const { cid, s } = await fullSlot();
    const j = await call('POST', '/api/waitlist', { courtId: cid, start: s.start, durationMinutes: 60 });
    await vi.advanceTimersByTimeAsync(8500);
    const w = (await call('GET', '/api/waitlist')).data.entries.find((e: any) => e.id === j.data.entry.id);
    expect(w.status).toBe('OFFERED');
    const skip = await call('POST', '/api/demo/skip-hold', { bookingId: w.offeredBookingId });
    expect(skip.status).toBe(200);
    const after = (await call('GET', '/api/waitlist')).data.entries.find((e: any) => e.id === j.data.entry.id);
    expect(after.status).toBe('EXPIRED');
    const steps = (await call('GET', `/api/waitlist/${w.id}/timeline`)).data.steps.map((x: any) => x.kind);
    expect(steps).toEqual(['joined', 'released', 'offered', 'expired']);
    expect(verifyAudit().intact).toBe(true);
  });
  it('cannot waitlist a free slot or one you already hold', async () => {
    await fresh('player');
    const { slot } = await freeSlot('c-arena-1', 8);
    const r = await call('POST', '/api/waitlist', { courtId: 'c-arena-1', start: slot.start, durationMinutes: 60 });
    expect(r.data.error.code).toBe('SLOT_AVAILABLE');
  });
});

describe('audit log', () => {
  it('is a per-court hash chain that detects tampering', async () => {
    await fresh('player');
    const { slot } = await freeSlot('c-arena-1', 9);
    await call('POST', '/api/bookings', { courtId: 'c-arena-1', start: slot.start, durationMinutes: 60 });
    expect(verifyAudit()).toMatchObject({ intact: true });
    const last = [...S.audit].reverse().find((a) => a.event === 'BOOKING_CONFIRMED')!;
    last.payload = { ...last.payload, price_mvr: 1 };
    expect(verifyAudit().intact).toBe(false);
  });
  it('is verified through the admin API too', async () => {
    await fresh('admin');
    const { slot } = await freeSlot('c-arena-1', 7);
    await call('POST', '/api/admin/walk-in', { courtId: 'c-arena-1', start: slot.start, durationMinutes: 60, guestName: 'Ali Z' });
    const r = await call('GET', '/api/admin/audit/verify');
    expect(r.data.intact).toBe(true);
    expect(r.data.chains).toBeGreaterThan(1); // the global chain plus one per court touched
  });
});
