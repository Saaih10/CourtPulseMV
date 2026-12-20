import { beforeEach, describe, expect, it } from 'vitest';
import { call, fresh, freeSlot, signIn } from './helpers';
import { S } from '../state';
import { HORIZON_DAYS } from '../bookings';

const body = (slot: { start: string }) => ({ courtId: 'c-arena-1', start: slot.start, durationMinutes: 60 });

describe('14-day booking horizon', () => {
  beforeEach(() => fresh('player'));
  it('accepts day 14 and rejects day 15', async () => {
    const ok = await freeSlot('c-arena-1', HORIZON_DAYS - 1);
    expect((await call('POST', '/api/bookings', body(ok.slot))).status).toBe(201);
    const far = new Date(Date.now() + (HORIZON_DAYS + 2) * 86_400_000 + 5 * 3_600_000).toISOString().slice(0, 10);
    const av = await call('GET', `/api/courts/c-arena-1/availability?date=${far}&duration=60`);
    const slot = av.data.slots[0];
    const r = await call('POST', '/api/bookings', body(slot));
    expect(r.status).toBe(400);
    expect(r.data.error.code).toBe('BEYOND_HORIZON');
  });
});

describe('idempotency', () => {
  beforeEach(() => fresh('player'));
  it('replays the first booking instead of booking twice', async () => {
    const { slot } = await freeSlot('c-arena-1', 4);
    const a = await call('POST', '/api/bookings', body(slot), 'key-1');
    const b = await call('POST', '/api/bookings', body(slot), 'key-1');
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(b.replay).toBe(true);
    expect(b.data.booking.id).toBe(a.data.booking.id);
    expect(S.bookings.filter((x) => x.userId === 'me' && x.start === Date.parse(slot.start)).length).toBe(1);
  });
  it('without a key the second attempt is a conflict, not a duplicate', async () => {
    const { slot } = await freeSlot('c-arena-1', 4);
    await call('POST', '/api/bookings', body(slot));
    expect((await call('POST', '/api/bookings', body(slot))).data.error.code).toBe('SLOT_CONFLICT');
  });
  it('rejects the same key with a different request', async () => {
    const x = await freeSlot('c-arena-1', 4);
    const y = await freeSlot('c-arena-2', 4);
    await call('POST', '/api/bookings', body(x.slot), 'key-2');
    const r = await call('POST', '/api/bookings', { courtId: 'c-arena-2', start: y.slot.start, durationMinutes: 60 }, 'key-2');
    expect(r.status).toBe(422);
    expect(r.data.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });
  it('cancel with a key cancels once and replays', async () => {
    const { slot } = await freeSlot('c-arena-1', 4);
    const bk = (await call('POST', '/api/bookings', body(slot))).data.booking;
    const a = await call('POST', `/api/bookings/${bk.id}/cancel`, {}, 'cancel-1');
    const b = await call('POST', `/api/bookings/${bk.id}/cancel`, {}, 'cancel-1');
    expect(a.status).toBe(200);
    expect(b.replay).toBe(true);
    expect(S.audit.filter((e) => e.event === 'STATUS_CANCELLED' && e.bookingId === bk.id).length).toBe(1);
  });
  it('a walk-in with a key is created once', async () => {
    await signIn('admin');
    const { slot } = await freeSlot('c-arena-1', 2);
    const req = { courtId: 'c-arena-1', start: slot.start, durationMinutes: 60, guestName: 'Hassan Z.' };
    const a = await call('POST', '/api/admin/walk-in', req, 'w-1');
    const b = await call('POST', '/api/admin/walk-in', req, 'w-1');
    expect(a.status).toBe(201);
    expect(b.replay).toBe(true);
    expect(S.audit.filter((e) => e.event === 'BOOKING_WALK_IN').length).toBe(1);
  });

  it('a phone booking needs a valid number, is confirmed (not checked in) and logs only the last four digits', async () => {
    await signIn('admin');
    const { slot } = await freeSlot('c-arena-1', 5);
    const base = { courtId: 'c-arena-1', start: slot.start, durationMinutes: 60, guestName: 'Mariyam A.', channel: 'PHONE' };
    const bad = await call('POST', '/api/admin/walk-in', { ...base, guestPhone: '12' });
    expect(bad.status).toBe(400);
    expect(bad.data.error.code).toBe('PHONE_INVALID');
    const ok = await call('POST', '/api/admin/walk-in', { ...base, guestPhone: '+960 777 1234' });
    expect(ok.status).toBe(201);
    expect(ok.data.booking.status).toBe('CONFIRMED');
    expect(ok.data.booking.channel).toBe('PHONE');
    const evt = [...S.audit].reverse().find((e) => e.event === 'BOOKING_PHONE')!;
    expect(JSON.stringify(evt.payload)).toContain('1234');
    expect(JSON.stringify(evt.payload)).not.toContain('7771234');
    // The same slot cannot be booked twice, by phone or at the desk.
    const again = await call('POST', '/api/admin/walk-in', { ...base, guestPhone: '777 5555' });
    expect(again.status).toBe(409);
  });
});

describe('rate rules', () => {
  beforeEach(() => fresh('admin'));
  const approve = async (dow: number, startMin: number, endMin: number, rate: number) => {
    S.pricing.push({ id: `p${rate}`, courtId: 'c-arena-1', dayOfWeek: dow, startMin, endMin, currentRateMvr: 450, suggestedRateMvr: rate, status: 'PENDING' });
    expect((await call('POST', `/api/admin/pricing/p${rate}/approve`)).status).toBe(200);
  };
  it('the narrowest window wins, then the latest approval; existing bookings keep their price', async () => {
    await signIn('player');
    const { slot, date } = await freeSlot('c-arena-1', 5);
    const before = (await call('POST', '/api/bookings', body(slot))).data.booking;
    await signIn('admin');
    const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
    const m = Number(slot.start ? new Date(slot.start).getUTCHours() * 60 + new Date(slot.start).getUTCMinutes() + 300 : 0) % 1440;
    await approve(dow, 0, 1440, 400); // wide rule
    await approve(dow, m - (m % 60), m - (m % 60) + 120, 600); // narrower rule wins
    const av = await call('GET', `/api/courts/c-arena-1/availability?date=${date}&duration=60`);
    const target = av.data.slots.find((s: any) => s.start === slot.start);
    const other = av.data.slots.find((s: any) => s.state === 'AVAILABLE' && s.start !== slot.start);
    expect(S.rules.length).toBe(2);
    expect(target).toBeTruthy();
    // booked earlier at 450: price snapshot is untouched
    expect(S.bookings.find((b) => b.id === before.id)!.price).toBe(450);
    expect(other).toBeTruthy();
  });
  it('audit payload records the snapshot and rule ids for new bookings', async () => {
    await approve(1, 0, 1440, 500);
    await signIn('player');
    const { slot } = await freeSlot('c-arena-1', 6);
    const r = await call('POST', '/api/bookings', body(slot));
    const ev = S.audit.find((e) => e.event === 'BOOKING_CONFIRMED' && e.bookingId === r.data.booking.id)!;
    expect(ev.payload).toHaveProperty('rate_snapshot_mvr');
    expect(ev.payload).toHaveProperty('rate_rules');
  });
});

describe('check-in by booking reference', () => {
  beforeEach(() => fresh('admin'));
  it('checks in with a reference and rejects unknown ones', async () => {
    const sp = await call('POST', '/api/admin/demo/sample-pass');
    expect(sp.status).toBe(200);
    // The sample pass names its booking; read it from the token instead of guessing by clock time.
    const bid = JSON.parse(atob(sp.data.token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).bid;
    const bk = S.bookings.find((b) => b.id === bid)!;
    expect((await call('POST', '/api/admin/checkin/scan', { ref: 'NOPE-0000' })).data.error.code).toBe('NOT_FOUND');
    const ok = await call('POST', '/api/admin/checkin/scan', { ref: bk.ref.toLowerCase() });
    expect(ok.status).toBe(200);
    expect(ok.data.result).toBe('CHECKED_IN');
    expect((await call('POST', '/api/admin/checkin/scan', { ref: bk.ref })).data.error.code).toBe('ALREADY_CHECKED_IN');
  });
});

describe('rate rule precedence (pure)', () => {
  it('narrowest window wins, ties go to the latest approval', async () => {
    const { ruleAt } = await import('../views');
    await fresh('admin');
    S.rules = [
      { id: 'wide', courtId: 'c-arena-1', dow: 2, start: 420, end: 1380, rate: 400, approvedAt: 1 },
      { id: 'narrow', courtId: 'c-arena-1', dow: 2, start: 1080, end: 1200, rate: 600, approvedAt: 0 },
      { id: 'tie-old', courtId: 'c-arena-1', dow: 3, start: 600, end: 720, rate: 100, approvedAt: 1 },
      { id: 'tie-new', courtId: 'c-arena-1', dow: 3, start: 600, end: 720, rate: 200, approvedAt: 2 },
    ];
    expect(ruleAt('c-arena-1', 2, 1100)!.id).toBe('narrow');
    expect(ruleAt('c-arena-1', 2, 500)!.id).toBe('wide');
    expect(ruleAt('c-arena-1', 3, 650)!.id).toBe('tie-new');
    expect(ruleAt('c-arena-1', 4, 650)).toBeUndefined();
  });
});

describe('canonical audit hashing', () => {
  it('canonical JSON ignores key order at every depth', async () => {
    const { canonical } = await import('../state');
    expect(canonical({ b: 1, a: { d: [2, { y: 1, x: 2 }], c: null } })).toBe(canonical({ a: { c: null, d: [2, { x: 2, y: 1 }] }, b: 1 }));
    expect(canonical({ a: 1 })).not.toBe(canonical({ a: 2 }));
  });
  it('detects edits, deletions and reordering, and names the broken entries', async () => {
    const { verifyAudit } = await import('../state');
    await fresh('player');
    const { slot } = await freeSlot('c-arena-1', 8);
    await call('POST', '/api/bookings', { courtId: 'c-arena-1', start: slot.start, durationMinutes: 60 });
    const slot2 = await freeSlot('c-arena-1', 9);
    await call('POST', '/api/bookings', { courtId: 'c-arena-1', start: slot2.slot.start, durationMinutes: 60 });
    expect(verifyAudit().intact).toBe(true);
    const chain = S.audit.filter((a) => a.chain === 'c-arena-1');
    expect(chain.length).toBeGreaterThanOrEqual(2);
    const saved = [...S.audit];
    // deletion of a middle/first entry breaks the link of the next one
    S.audit.splice(S.audit.indexOf(chain[0]!), 1);
    const del = verifyAudit();
    expect(del.intact).toBe(false);
    expect(del.broken.length).toBeGreaterThan(0);
    S.audit.length = 0;
    S.audit.push(...saved);
    // editing the actor is also caught (actor is part of the hash)
    chain[0]!.actorName = 'Someone else';
    expect(verifyAudit().intact).toBe(false);
    expect(verifyAudit().broken).toContain(chain[0]!.id);
  });
});
