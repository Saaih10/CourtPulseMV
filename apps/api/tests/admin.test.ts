import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool, q, q1 } from '../src/db.js';
import { sweepNoShows } from '../src/domain/noshow.js';
import { Ctx, boot, call, freeSlot, makeUsers, shutdown } from './helpers.js';

let c: Ctx;
const ADMIN = 'u-admin'; // Hulhumalé
const MALE = 'u-admin-male';
const SUPER = 'u-super';
beforeAll(async () => {
  c = await boot({ worker: true });
});
afterAll(async () => {
  await shutdown(c);
});

describe('who can reach the admin API', () => {
  it('refuses a player and a signed-out caller on every admin route', async () => {
    const [u] = await makeUsers(1, 'plr');
    for (const p of ['/api/admin/kpis', '/api/admin/heatmap', '/api/admin/forecast', '/api/admin/pricing', '/api/admin/audit', '/api/admin/catalog', '/api/admin/bookings.csv']) {
      expect((await call(c.app, 'GET', p, { as: u })).status, p).toBe(403);
      expect((await call(c.app, 'GET', p)).status, p).toBe(401);
    }
    expect((await call(c.app, 'POST', '/api/admin/walk-in', { as: u, body: {} })).status).toBe(403);
  });

  it("keeps a regional admin inside their region, but a super admin sees both", async () => {
    expect((await call(c.app, 'GET', '/api/admin/kpis?facilityId=f-arena', { as: MALE })).status).toBe(403);
    expect((await call(c.app, 'GET', '/api/admin/bookings.csv?facilityId=f-arena', { as: MALE })).status).toBe(403);
    expect((await call(c.app, 'GET', '/api/admin/kpis?facilityId=f-arena', { as: ADMIN })).status).toBe(200);
    const cat = await call(c.app, 'GET', '/api/admin/catalog', { as: SUPER });
    expect(cat.body.facilities.length).toBe(7);
    expect((await call(c.app, 'GET', '/api/admin/catalog', { as: ADMIN })).body.facilities.length).toBe(5);
  });
});

describe('analytics read from the real data', () => {
  it('reports KPIs, including a genuine zero for overlapping bookings', async () => {
    const k = (await call(c.app, 'GET', '/api/admin/kpis?facilityId=f-arena', { as: ADMIN })).body;
    expect(k.doubleBookingPairs).toBe(0);
    expect(k.doubleBookingRatePct).toBe(0);
    expect(k.occupancyPct).toBeGreaterThan(5);
    expect(k.backfill).toEqual(expect.objectContaining({ cancelled: expect.any(Number), recovered: expect.any(Number) }));
  });

  it('draws the heat map with the Friday prayer closure marked closed, not empty', async () => {
    const h = (await call(c.app, 'GET', '/api/admin/heatmap?facilityId=f-arena&weeks=8', { as: ADMIN })).body;
    expect(h.cells).toHaveLength(7 * 17);
    // 12:00 to 13:00 on a Friday sits wholly inside the 11:30 to 13:30 prayer closure, so it is closed, not 0% busy.
    expect(h.cells.find((x: any) => x.dow === 5 && x.hour === 12).closed).toBe(true);
    expect(h.cells.find((x: any) => x.dow === 5 && x.hour === 12).utilizationPct).toBeNull();
    expect(h.cells.find((x: any) => x.dow === 5 && x.hour === 11).closed).toBe(false); // half of this hour is still open
    expect(h.cells.find((x: any) => x.dow === 0 && x.hour === 12).closed).toBe(false); // an ordinary Sunday noon
    expect(h.cells.filter((x: any) => x.utilizationPct !== null && x.utilizationPct >= 85).length).toBeGreaterThan(0);
    const cell = (await call(c.app, 'GET', '/api/admin/heatmap/cell?facilityId=f-arena&dow=2&hour=20', { as: ADMIN })).body;
    expect(cell.courts.length).toBe(4);
  });

  it('returns a forecast with metrics and 7, 14 and 30 day horizons, falling back if the Python service is down', async () => {
    for (const horizon of [7, 14, 30]) {
      const f = (await call(c.app, 'GET', `/api/admin/forecast?facilityId=f-arena&horizon=${horizon}`, { as: ADMIN })).body;
      expect(f.daily).toHaveLength(horizon);
      expect(f.metrics.mae).toBeGreaterThanOrEqual(0);
      expect(['python', 'fallback']).toContain(f.engine);
    }
  });
});

describe('check-in with signed QR passes', () => {
  it('accepts a fresh pass once, rejects a replay, a tampered pass and another facility, and logs every rejection', async () => {
    const sp = (await call(c.app, 'POST', '/api/admin/demo/sample-pass?facilityId=f-arena', { as: ADMIN, body: { facilityId: 'f-arena' } })).body;
    expect(sp.token).toMatch(/^cp1\./);
    const scan = (as: string, token: string) => call(c.app, 'POST', '/api/admin/checkin/scan', { as, body: { token } });
    expect((await scan(MALE, sp.token)).body.error.code).toBe('WRONG_FACILITY');
    const [v, body, sig] = sp.token.split('.');
    expect((await scan(ADMIN, `${v}.${body}.${'A'.repeat(sig.length)}`)).body.error.code).toBe('BAD_SIGNATURE');
    expect((await scan(ADMIN, `${v}.${body.slice(0, -3)}AAA.${sig}`)).body.error.code).toBe('BAD_SIGNATURE');
    expect((await scan(ADMIN, 'garbage')).body.error.code).toBe('MALFORMED');
    const ok = await scan(ADMIN, sp.token);
    expect(ok.status).toBe(200);
    expect(ok.body.booking.status).toBe('CHECKED_IN');
    expect((await scan(ADMIN, sp.token)).body.error.code).toBe('REPLAYED');
    const rejected = await q1<{ n: number }>("SELECT count(*)::int AS n FROM audit_log WHERE event = 'CHECKIN_REJECTED'");
    expect(rejected!.n).toBeGreaterThanOrEqual(4);
  });

  it('two scans of the same pass at the same instant: only one succeeds', async () => {
    const sp = (await call(c.app, 'POST', '/api/admin/demo/sample-pass', { as: SUPER, body: {} })).body;
    const both = await Promise.all([call(c.app, 'POST', '/api/admin/checkin/scan', { as: SUPER, body: { token: sp.token } }), call(c.app, 'POST', '/api/admin/checkin/scan', { as: SUPER, body: { token: sp.token } })]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it('a player cannot open a pass for someone else’s booking', async () => {
    const [a, b] = await makeUsers(2, 'qr');
    const { slot } = await freeSlot(c.app, 'c-youth-a', 5);
    const bk = await call(c.app, 'POST', '/api/bookings', { as: a, body: { courtId: 'c-youth-a', start: slot.start, durationMinutes: 60 } });
    expect((await call(c.app, 'GET', `/api/bookings/${bk.body.booking.id}/qr`, { as: a })).status).toBe(200);
    expect((await call(c.app, 'GET', `/api/bookings/${bk.body.booking.id}/qr`, { as: b })).status).toBe(409);
    expect((await call(c.app, 'POST', `/api/bookings/${bk.body.booking.id}/cancel`, { as: b })).status).toBe(404);
  });
});

describe('the audit log is tamper-evident and append-only', () => {
  it('verifies, refuses edits at the database, and detects a forced edit', async () => {
    expect((await call(c.app, 'GET', '/api/admin/audit/verify', { as: SUPER })).body.intact).toBe(true);
    await expect(q("UPDATE audit_log SET event = 'X' WHERE id = (SELECT min(id) FROM audit_log)")).rejects.toThrow(/append-only/);
    await expect(q('DELETE FROM audit_log WHERE id = (SELECT min(id) FROM audit_log)')).rejects.toThrow(/append-only/);
    // An attacker with the database owner's rights switches the trigger off and edits an entry: the chain still catches it.
    await q('ALTER TABLE audit_log DISABLE TRIGGER audit_log_no_update');
    try {
      await q("UPDATE audit_log SET payload = '{\"forged\":true}' WHERE id = (SELECT id FROM audit_log WHERE court_id IS NOT NULL ORDER BY id LIMIT 1 OFFSET 3)");
      const v = (await call(c.app, 'GET', '/api/admin/audit/verify', { as: SUPER })).body;
      expect(v.intact).toBe(false);
      expect(v.broken.length).toBeGreaterThan(0);
    } finally {
      await q('ALTER TABLE audit_log ENABLE TRIGGER audit_log_no_update');
    }
  });
});

describe('reports, front desk and the catalogue', () => {
  it('exports a CSV scoped to the facility, neutralising spreadsheet formulas, and logs the export', async () => {
    const walk = await call(c.app, 'POST', '/api/admin/walk-in', { as: ADMIN, body: { courtId: 'c-arena-4', start: (await freeSlot(c.app, 'c-arena-4', 4)).slot.start, guestName: '=HYPERLINK("http://evil.example","x")', channel: 'PHONE', guestPhone: '777 1234', durationMinutes: 60 } });
    expect(walk.status).toBe(201);
    expect(walk.body.booking.channel).toBe('PHONE');
    const csv = await call(c.app, 'GET', '/api/admin/bookings.csv?facilityId=f-arena', { as: ADMIN });
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    const lines = String(csv.body).split('\r\n');
    expect(lines[0]).toBe('reference,facility,court,sport,date,start,end,minutes,status,source,price_mvr,player,created_at');
    expect(lines.length).toBeGreaterThan(100);
    expect(String(csv.body)).toContain(`"'=HYPERLINK(""http://evil.example"",""x"")"`);
    expect(lines.every((l, i) => i === 0 || l.includes('Hulhumalé Futsal Arena'))).toBe(true);
    expect((await q1<{ n: number }>("SELECT count(*)::int AS n FROM audit_log WHERE event = 'REPORT_EXPORTED'"))!.n).toBeGreaterThan(0);
    expect((await call(c.app, 'GET', '/api/admin/bookings.csv?from=2026-12-31&to=2026-01-01', { as: ADMIN })).status).toBe(400);
  });

  it('refuses a phone booking with a bad number and a walk-in with no name', async () => {
    const start = (await freeSlot(c.app, 'c-arena-3', 5)).slot.start;
    expect((await call(c.app, 'POST', '/api/admin/walk-in', { as: ADMIN, body: { courtId: 'c-arena-3', start, guestName: 'Ali', channel: 'PHONE', guestPhone: '123' } })).body.error.code).toBe('PHONE_INVALID');
    expect((await call(c.app, 'POST', '/api/admin/walk-in', { as: ADMIN, body: { courtId: 'c-arena-3', start, guestName: '' } })).body.error.code).toBe('NAME_REQUIRED');
  });

  it('lets a regional admin add and edit a court in their region only, and refuses hours that strand a booking', async () => {
    const add = await call(c.app, 'POST', '/api/admin/courts', { as: ADMIN, body: { facilityId: 'f-arena', name: 'Court 9', sport: 'FUTSAL', surface: 'indoor-synthetic', indoor: true, baseRateMvr: 480, opens: 420, closes: 1380 } });
    expect(add.status).toBe(201);
    expect((await call(c.app, 'POST', '/api/admin/courts', { as: MALE, body: { facilityId: 'f-arena', name: 'Court 8', sport: 'FUTSAL', surface: 'indoor-synthetic', baseRateMvr: 480, opens: 420, closes: 1380 } })).status).toBe(403);
    expect((await call(c.app, 'POST', '/api/admin/courts', { as: ADMIN, body: { facilityId: 'f-arena', name: 'Court 8', sport: 'FUTSAL', surface: 'indoor-synthetic', baseRateMvr: 10, opens: 420, closes: 1380 } })).body.error.code).toBe('RATE_INVALID');
    expect((await call(c.app, 'PATCH', '/api/admin/courts/c-arena-1', { as: ADMIN, body: { opens: 660 } })).body.error.code).toBe('HOURS_CONFLICT');
  });

  it('generates pricing suggestions and applies an approved one to new bookings only', async () => {
    const gen = await call(c.app, 'POST', '/api/admin/pricing/generate?facilityId=f-arena', { as: ADMIN, body: { facilityId: 'f-arena' } });
    expect(gen.body.created).toBeGreaterThan(0);
    const rec = (await call(c.app, 'GET', '/api/admin/pricing?facilityId=f-arena', { as: ADMIN })).body.recommendations.find((r: any) => r.status === 'PENDING');
    expect(rec.advisory).toBe(true);
    const ok = await call(c.app, 'POST', `/api/admin/pricing/${rec.id}/approve`, { as: ADMIN });
    expect(ok.body.status).toBe('APPROVED');
    expect((await call(c.app, 'POST', `/api/admin/pricing/${rec.id}/approve`, { as: ADMIN })).body.error.code).toBe('ALREADY_DECIDED');
    expect((await call(c.app, 'POST', `/api/admin/pricing/${rec.id}/approve`, { as: MALE })).status).toBe(404);
    expect(await q1("SELECT 1 FROM rate_rules WHERE court_id = $1", [rec.courtId])).toBeTruthy();
  });
});

describe('no-shows and the busy-Friday simulator', () => {
  it('marks a missed booking as a no-show, counts it against the player, and skips demo fixtures', async () => {
    const [u] = await makeUsers(1, 'ns');
    // two fresh courts so nothing seeded is in the way
    for (const id of ['c-ns-1', 'c-ns-2']) await q("INSERT INTO courts (id, facility_id, name, sport, surface, indoor, rate, opens, closes) VALUES ($1,'f-arena',$2,'FUTSAL','indoor-synthetic',true,450,420,1440)", [id, id]);
    await q("INSERT INTO bookings (id, ref, court_id, user_id, start_at, end_at, status, source, price) VALUES ('b-late-1','CP-LATE-001','c-ns-1',$1, now() - interval '40 minutes', now() + interval '20 minutes','CONFIRMED','DIRECT',450)", [u]);
    await q("INSERT INTO bookings (id, ref, court_id, user_id, start_at, end_at, status, source, price) VALUES ('b-demo-late','CP-LATE-002','c-ns-2',$1, now() - interval '40 minutes', now() + interval '20 minutes','CONFIRMED','DIRECT',450)", [u]);
    expect(await sweepNoShows()).toBeGreaterThanOrEqual(1);
    expect((await q1<any>("SELECT status FROM bookings WHERE id = 'b-late-1'"))!.status).toBe('NO_SHOW');
    expect((await q1<any>("SELECT status FROM bookings WHERE id = 'b-demo-late'"))!.status).toBe('CONFIRMED');
    expect((await call(c.app, 'GET', '/api/auth/me', { as: u })).body.user.noShowCount).toBe(1);
    expect((await call(c.app, 'GET', '/api/notifications', { as: u })).body.notifications.some((n: any) => n.kind === 'BOOKING_NO_SHOW')).toBe(true);
  });

  it('busy Friday: 12 simultaneous players, 1 booked, 11 blocked, and the queue cascades', async () => {
    const r = (await call(c.app, 'POST', '/api/admin/demo/simulate-friday?facilityId=f-arena', { as: ADMIN, body: { facilityId: 'f-arena' } })).body;
    expect(r.counts.attempts).toBe(12);
    expect(r.counts.booked).toBe(1);
    expect(r.counts.blocked).toBe(11);
    expect(r.counts.offers).toBeGreaterThanOrEqual(1);
    expect(r.steps).toHaveLength(5);
  });

  it('Reset puts the sample data back and clears the audit trail to a fresh verified chain', async () => {
    expect((await call(c.app, 'POST', '/api/demo/reset', { as: ADMIN })).status).toBe(200);
    expect((await q1<{ n: number }>('SELECT count(*)::int AS n FROM courts'))!.n).toBe(20);
    expect((await call(c.app, 'GET', '/api/admin/audit/verify', { as: ADMIN })).body.intact).toBe(true);
    await pool.query('SELECT 1');
  });
});
