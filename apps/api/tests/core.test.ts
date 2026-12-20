import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q, q1 } from '../src/db.js';
import { Ctx, boot, call, freeSlot, makeUsers, shutdown } from './helpers.js';

let c: Ctx;
beforeAll(async () => {
  c = await boot({ worker: true });
});
afterAll(async () => {
  await shutdown(c);
});

describe('the database refuses overlapping bookings, whatever the timing', () => {
  it('50 different players race for one slot at the same moment: exactly 1 wins, 49 get 409', async () => {
    const users = await makeUsers(50, 'race');
    const { slot, start } = await freeSlot(c.app, 'c-arena-1', 5);
    const results = await Promise.all(users.map((u) => call(c.app, 'POST', '/api/bookings', { as: u, body: { courtId: 'c-arena-1', start: slot.start, durationMinutes: 60 } })));
    const codes = results.map((r) => r.status);
    expect(codes.filter((s) => s === 201)).toHaveLength(1);
    expect(codes.filter((s) => s === 409)).toHaveLength(49);
    expect(results.filter((r) => r.status === 409).every((r) => r.body.error.code === 'SLOT_CONFLICT')).toBe(true);
    // Verified in the database itself, not just from the responses
    const active = await q("SELECT 1 FROM bookings WHERE court_id = 'c-arena-1' AND start_at = $1 AND status IN ('HELD','CONFIRMED','CHECKED_IN')", [new Date(start).toISOString()]);
    expect(active).toHaveLength(1);
    // Refusals are audited just after the answer goes out, so wait for the 49 entries to land (they always do, within a moment).
    let blockedCount = 0;
    for (let i = 0; i < 100 && blockedCount < 49; i++) {
      blockedCount = (await q1<{ n: number }>("SELECT count(*)::int AS n FROM audit_log WHERE event = 'CONFLICT_BLOCKED' AND court_id = 'c-arena-1' AND payload->>'slot_start' = $1", [slot.start]))!.n;
      if (blockedCount < 49) await new Promise((r) => setTimeout(r, 100));
    }
    expect(blockedCount).toBe(49);
  });

  it('a 90-minute request that partly overlaps a 60-minute booking is refused; back-to-back slots are both fine', async () => {
    const [a, b] = await makeUsers(2, 'ovl');
    const { slot } = await freeSlot(c.app, 'c-arena-3', 4);
    expect((await call(c.app, 'POST', '/api/bookings', { as: a, body: { courtId: 'c-arena-3', start: slot.start, durationMinutes: 60 } })).status).toBe(201);
    const overlap = await call(c.app, 'POST', '/api/bookings', { as: b, body: { courtId: 'c-arena-3', start: slot.start, durationMinutes: 90 } });
    expect(overlap.status).toBe(409);
    const next = new Date(Date.parse(slot.start) + 3_600_000).toISOString();
    expect((await call(c.app, 'POST', '/api/bookings', { as: b, body: { courtId: 'c-arena-3', start: next, durationMinutes: 60 } })).status).toBe(201);
  });

  it('one player firing many requests at once cannot get past the 6-booking cap', async () => {
    const [u] = await makeUsers(1, 'cap');
    const reqs: Promise<any>[] = [];
    for (let i = 0; i < 12; i++) {
      const { slot } = await freeSlot(c.app, `c-henveiru-${(i % 3) + 1}`, 2 + Math.floor(i / 3));
      reqs.push(call(c.app, 'POST', '/api/bookings', { as: u, body: { courtId: `c-henveiru-${(i % 3) + 1}`, start: slot.start, durationMinutes: 60 } }));
    }
    const out = await Promise.all(reqs);
    expect(out.filter((r) => r.status === 201).length).toBeLessThanOrEqual(6);
    expect(out.some((r) => r.status === 409 && r.body.error.code === 'BOOKING_LIMIT')).toBe(true);
  });

  it('a cancelled booking frees its slot for someone else', async () => {
    const [a, b] = await makeUsers(2, 'cx');
    const { slot } = await freeSlot(c.app, 'c-arena-4', 6);
    const first = await call(c.app, 'POST', '/api/bookings', { as: a, body: { courtId: 'c-arena-4', start: slot.start, durationMinutes: 60 } });
    expect(first.status).toBe(201);
    expect((await call(c.app, 'POST', `/api/bookings/${first.body.booking.id}/cancel`, { as: a })).status).toBe(200);
    expect((await call(c.app, 'POST', '/api/bookings', { as: b, body: { courtId: 'c-arena-4', start: slot.start, durationMinutes: 60 } })).status).toBe(201);
  });
});

describe('idempotency keys', () => {
  it('replays the first success for the same key and body, and refuses the same key with a different body', async () => {
    const [u] = await makeUsers(1, 'idem');
    const { slot } = await freeSlot(c.app, 'c-youth-a', 3);
    const key = { 'idempotency-key': `k-${Math.random()}` };
    const body = { courtId: 'c-youth-a', start: slot.start, durationMinutes: 60 };
    const one = await call(c.app, 'POST', '/api/bookings', { as: u, body, headers: key });
    const two = await call(c.app, 'POST', '/api/bookings', { as: u, body, headers: key });
    expect(one.status).toBe(201);
    expect(two.status).toBe(201);
    expect(two.headers['idempotent-replay']).toBe('true');
    expect(two.body.booking.id).toBe(one.body.booking.id);
    const other = await call(c.app, 'POST', '/api/bookings', { as: u, body: { ...body, durationMinutes: 90 }, headers: key });
    expect(other.status).toBe(422);
    expect(other.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });
});

describe('sessions and passwords', () => {
  it('stores an Argon2id hash, sets an HttpOnly cookie, and never returns the hash', async () => {
    const email = `argon-${Math.random().toString(36).slice(2, 6)}@example.test`;
    const reg = await call(c.app, 'POST', '/api/auth/register', { body: { name: 'Argon Tester', email, password: 'Sup3rSecret99' } });
    expect(reg.status).toBe(201);
    const cookie = String(reg.headers['set-cookie']);
    expect(cookie).toMatch(/cp_session=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    const row = await q1<{ password_hash: string }>('SELECT password_hash FROM users WHERE email = $1', [email]);
    expect(row!.password_hash).toMatch(/^\$argon2id\$/);
    expect(JSON.stringify(reg.body)).not.toContain('argon2');
  });

  it('locks an account after five wrong passwords and gives one error for unknown and wrong', async () => {
    const email = `lock-${Math.random().toString(36).slice(2, 6)}@example.test`;
    await call(c.app, 'POST', '/api/auth/register', { body: { name: 'Lock Tester', email, password: 'Sup3rSecret99' } });
    const wrong = await call(c.app, 'POST', '/api/auth/login', { body: { email, password: 'nope-nope-1' } });
    const unknown = await call(c.app, 'POST', '/api/auth/login', { body: { email: 'nobody@example.test', password: 'whatever1' } });
    expect([wrong.status, unknown.status]).toEqual([401, 401]);
    expect(wrong.body.error.message).toBe(unknown.body.error.message);
    for (let i = 0; i < 4; i++) await call(c.app, 'POST', '/api/auth/login', { body: { email, password: `wrong-guess-${i}` } });
    expect((await call(c.app, 'POST', '/api/auth/login', { body: { email, password: 'Sup3rSecret99' } })).status).toBe(429);
  });

  it('keeps the one-click sample roles, and a disabled account loses access immediately', async () => {
    const login = await call(c.app, 'POST', '/api/auth/login', { body: { email: 'player@courtpulse.mv' } });
    expect(login.status).toBe(200);
    const [u] = await makeUsers(1, 'dis');
    expect((await call(c.app, 'GET', '/api/auth/me', { as: u })).status).toBe(200);
    await q('UPDATE users SET active = false WHERE id = $1', [u]);
    expect((await call(c.app, 'GET', '/api/auth/me', { as: u })).status).toBe(401);
  });
});

describe('waitlist cascade through the background worker', () => {
  it('offers a cancelled slot to the top-ranked waiting player with a 15-minute Redis-backed hold', async () => {
    const [holder, w1, w2] = await makeUsers(3, 'wl');
    const { slot } = await freeSlot(c.app, 'c-arena-2', 7);
    const b = await call(c.app, 'POST', '/api/bookings', { as: holder, body: { courtId: 'c-arena-2', start: slot.start, durationMinutes: 60 } });
    expect(b.status).toBe(201);
    // w1 has the better record, so should be offered first
    await q('UPDATE users SET completed = 40, no_shows = 0 WHERE id = $1', [w1]);
    await q('UPDATE users SET completed = 5, no_shows = 3 WHERE id = $1', [w2]);
    const j1 = await call(c.app, 'POST', '/api/waitlist', { as: w1, body: { courtId: 'c-arena-2', start: slot.start, durationMinutes: 60 } });
    const j2 = await call(c.app, 'POST', '/api/waitlist', { as: w2, body: { courtId: 'c-arena-2', start: slot.start, durationMinutes: 60 } });
    expect(j1.status).toBe(201);
    expect(j2.status).toBe(201);
    await call(c.app, 'POST', `/api/bookings/${b.body.booking.id}/cancel`, { as: holder });
    let held: any;
    for (let i = 0; i < 40 && !held; i++) {
      held = await q1("SELECT * FROM bookings WHERE court_id = 'c-arena-2' AND start_at = $1 AND status = 'HELD'", [slot.start]);
      if (!held) await new Promise((r) => setTimeout(r, 250));
    }
    expect(held, 'the worker placed a hold').toBeTruthy();
    expect(held.user_id).toBe(w1);
    const ttl = await (await import('../src/events.js')).redis.pttl(`hold:${held.id}`);
    expect(ttl).toBeGreaterThan(14 * 60_000);
    expect(ttl).toBeLessThanOrEqual(15 * 60_000);
    // the better-ranked player claims it, atomically
    const entry = (await call(c.app, 'GET', '/api/waitlist', { as: w1 })).body.entries.find((e: any) => e.status === 'OFFERED');
    const claim = await call(c.app, 'POST', `/api/waitlist/${entry.id}/claim`, { as: w1 });
    expect(claim.status).toBe(200);
    expect(claim.body.booking.status).toBe('CONFIRMED');
    expect((await call(c.app, 'POST', `/api/waitlist/${entry.id}/claim`, { as: w1 })).status).toBe(409);
  });

  it('cascades to the next player when the first declines', async () => {
    const [holder, w1, w2] = await makeUsers(3, 'cs');
    const { slot } = await freeSlot(c.app, 'c-arena-1', 8);
    const b = await call(c.app, 'POST', '/api/bookings', { as: holder, body: { courtId: 'c-arena-1', start: slot.start, durationMinutes: 60 } });
    await q('UPDATE users SET completed = 40 WHERE id = $1', [w1]);
    await call(c.app, 'POST', '/api/waitlist', { as: w1, body: { courtId: 'c-arena-1', start: slot.start, durationMinutes: 60 } });
    await call(c.app, 'POST', '/api/waitlist', { as: w2, body: { courtId: 'c-arena-1', start: slot.start, durationMinutes: 60 } });
    await call(c.app, 'POST', `/api/bookings/${b.body.booking.id}/cancel`, { as: holder });
    const waitFor = async (user: string) => {
      for (let i = 0; i < 40; i++) {
        const h = await q1("SELECT * FROM bookings WHERE court_id = 'c-arena-1' AND start_at = $1 AND status = 'HELD' AND user_id = $2", [slot.start, user]);
        if (h) return h;
        await new Promise((r) => setTimeout(r, 250));
      }
      return null;
    };
    expect(await waitFor(w1!)).toBeTruthy();
    const entry = (await call(c.app, 'GET', '/api/waitlist', { as: w1 })).body.entries.find((e: any) => e.status === 'OFFERED');
    expect((await call(c.app, 'POST', `/api/waitlist/${entry.id}/decline`, { as: w1 })).status).toBe(200);
    expect(await waitFor(w2!), 'the offer cascaded to the second player').toBeTruthy();
  });
});

describe('unexpected input never crashes the server', () => {
  it('answers malformed requests with a 4xx and a clean error body', async () => {
    const [u] = await makeUsers(1, 'bad');
    const bad: unknown[] = [{}, { courtId: 'c-arena-1' }, { courtId: 'c-arena-1', start: 'not-a-date' }, { courtId: 'nope', start: new Date(Date.now() + 86_400_000).toISOString() }, { courtId: { $ne: 1 }, start: 5 }];
    for (const body of bad) {
      const r = await call(c.app, 'POST', '/api/bookings', { as: u, body });
      expect(r.status, JSON.stringify(body)).toBeGreaterThanOrEqual(400);
      expect(r.status, JSON.stringify(body)).toBeLessThan(500);
      expect(r.body.error.code).toBeTruthy();
    }
    expect((await call(c.app, 'POST', '/api/waitlist', { as: u, body: { courtId: 'nope' } })).status).toBeLessThan(500);
  });
});
