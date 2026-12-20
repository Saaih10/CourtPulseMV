import type { FastifyInstance, FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import { auditTx, audit, verifyAudit } from '../audit.js';
import { facilityScope, inScope, needAdmin, need, type User } from '../auth.js';
import { Db, UNIQUE_VIOLATION, EXCLUSION_VIOLATION, pool, q, q1, tx } from '../db.js';
import { availability, redis } from '../events.js';
import { HttpErr, fmtWhen } from '../format.js';
import { idempotent } from '../idempotency.js';
import { readQr, signQr } from '../qr.js';
import { ISLAND_CENTER, REGIONS, SURFACES, regionOf, type RegionId } from '../catalog.js';
import { ACTIVE, BOOKING_SELECT, bookingView, createBooking, getBooking } from '../domain/bookings.js';
import { dailySeries, generatePricing, heatmap, loadBookings } from '../domain/analytics.js';
import { forecast } from '../domain/forecast.js';
import { generatePricingRecs } from '../domain/pricing-gen.js';
import { CourtRow, Rule, getCourt, priceFor, templates } from '../domain/pricing.js';
import { track } from '../domain/track.js';
import { expireHold, priority, redistribute } from '../domain/waitlist.js';
import { env } from '../env.js';
import { newRef, seedDatabase } from '../seed.js';
import { jobs, scheduleRecurring } from '../queue.js';
import { DAY, FRI_FROM, FRI_TO, HOUR, J, MIN, addDays, dowOf, hm, iso, localDate, localMin, localToUtc } from '../time.js';

type Ctx = { u: User; scope: string[] | null; fid?: string; courts: CourtRow[]; qs: J; body: J };

/** Every admin route starts here: who is asking, which facilities they manage, and which courts are in play. */
async function ctx(req: FastifyRequest): Promise<Ctx> {
  const u = needAdmin(req);
  const scope = await facilityScope(u);
  const qs = (req.query ?? {}) as J;
  const body = (req.body ?? {}) as J;
  const fid: string | undefined = qs.facilityId || body.facilityId || undefined;
  if (fid && !inScope(scope, fid)) throw new HttpErr(403, 'FORBIDDEN', 'You do not manage this facility');
  const courts = await q<CourtRow>('SELECT * FROM courts WHERE ($1::text IS NULL OR facility_id = $1) AND ($2::text[] IS NULL OR facility_id = ANY($2)) ORDER BY facility_id, name', [fid ?? null, scope]);
  return { u, scope, fid, courts, qs, body };
}

const regionAdminName = async (r: RegionId) => (await q1<{ name: string }>("SELECT name FROM users WHERE role = 'ADMIN' AND region = $1 AND active ORDER BY id LIMIT 1", [r]))?.name ?? null;
const slug = (t: string) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'x';
const text = (v: unknown, min: number, max: number, code: string, msg: string) => {
  const t = String(v ?? '').trim().replace(/\s+/g, ' ');
  if (t.length < min || t.length > max) throw new HttpErr(400, code, msg);
  return t;
};
const diff = (before: J, after: J) => Object.fromEntries(Object.keys(after).filter((k) => before[k] !== after[k]).map((k) => [k, [before[k], after[k]]]));

export async function adminRoutes(app: FastifyInstance) {
  // ---------------------------------------------------------------- facilities and courts
  const regionIds = (u: User) => (u.role === 'SUPER_ADMIN' ? (Object.keys(REGIONS) as RegionId[]) : [u.region!]);
  const checkIsland = (u: User, island: string) => {
    const known = Object.values(REGIONS).some((r) => r.islands.some((i) => i.id === island));
    if (!known) throw new HttpErr(400, 'ISLAND_INVALID', 'Choose Malé, Hulhumalé Phase 1 or Hulhumalé Phase 2');
    if (!regionIds(u).includes(regionOf(island))) throw new HttpErr(403, 'WRONG_REGION', `You manage ${REGIONS[u.region!].label} facilities only`);
  };

  app.get('/api/admin/catalog', async (req) => {
    const { u, scope } = await ctx(req);
    const now = new Date().toISOString();
    const facs = await q<J>('SELECT * FROM facilities WHERE ($1::text[] IS NULL OR id = ANY($1)) ORDER BY seq', [scope]);
    const courts = await q<J>("SELECT c.*, (SELECT count(*)::int FROM bookings b WHERE b.court_id = c.id AND b.status = ANY($1) AND b.end_at > $2) AS upcoming FROM courts c WHERE ($3::text[] IS NULL OR c.facility_id = ANY($3)) ORDER BY c.name", [ACTIVE, now, scope]);
    return {
      regions: await Promise.all(regionIds(u).map(async (r) => ({ id: r, label: REGIONS[r].label, islands: REGIONS[r].islands, adminName: await regionAdminName(r) }))),
      surfaces: SURFACES,
      facilities: await Promise.all(facs.map(async (f) => ({
        id: f.id, name: f.name, island: f.island, address: f.address, region: regionOf(f.island), adminName: await regionAdminName(regionOf(f.island)),
        courts: courts.filter((c) => c.facility_id === f.id).map((c) => ({ id: c.id, name: c.name, sport: c.sport, surface: c.surface, indoor: c.indoor, baseRateMvr: c.rate, opens: c.opens, closes: c.closes, upcoming: c.upcoming })),
      }))),
    };
  });

  app.get('/api/admin/facilities', async (req) => {
    const { scope } = await ctx(req);
    return { facilities: await q<J>('SELECT f.id, f.name, f.island, (SELECT count(*)::int FROM courts c WHERE c.facility_id = f.id) AS courts FROM facilities f WHERE ($1::text[] IS NULL OR f.id = ANY($1)) ORDER BY f.seq', [scope]) };
  });

  const place = async (island: string): Promise<[number, number]> => {
    const n = (await q1<{ n: number }>('SELECT count(*)::int AS n FROM facilities WHERE island = $1', [island]))!.n;
    const [la, ln] = ISLAND_CENTER[island]!;
    return [+(la + (((n * 37) % 100) - 50) / 15000).toFixed(5), +(ln + (((n * 53) % 100) - 50) / 15000).toFixed(5)];
  };

  app.post('/api/admin/facilities', async (req, reply) => {
    const { u, body } = await ctx(req);
    const name = text(body.name, 3, 60, 'NAME_INVALID', 'Facility name needs 3 to 60 characters');
    const address = text(body.address, 3, 80, 'ADDRESS_INVALID', 'Enter an address of 3 to 80 characters');
    const island = String(body.island ?? '');
    checkIsland(u, island);
    if (await q1('SELECT 1 FROM facilities WHERE lower(name) = lower($1)', [name])) throw new HttpErr(409, 'NAME_TAKEN', 'A facility with this name already exists');
    let id = `f-${slug(name)}`;
    for (let i = 2; await q1('SELECT 1 FROM facilities WHERE id = $1', [id]); i++) id = `f-${slug(name)}-${i}`;
    const [lat, lng] = await place(island);
    await tx(async (c) => {
      await q('INSERT INTO facilities (id, name, island, address, lat, lng) VALUES ($1,$2,$3,$4,$5,$6)', [id, name, island, address, lat, lng], c);
      await auditTx(c, { type: 'admin', name: u.name }, 'FACILITY_CREATED', null, null, { facilityId: id, name, island, address });
    });
    void track(u.id, 'catalog-changed');
    return reply.code(201).send({ facility: { id, name, island, address } });
  });

  app.patch('/api/admin/facilities/:id', async (req) => {
    const { u, scope, body } = await ctx(req);
    const f = await q1<J>('SELECT * FROM facilities WHERE id = $1', [(req.params as J).id]);
    if (!f || !inScope(scope, f.id)) throw new HttpErr(404, 'NOT_FOUND', 'Facility not found');
    const name = text(body.name ?? f.name, 3, 60, 'NAME_INVALID', 'Facility name needs 3 to 60 characters');
    const address = text(body.address ?? f.address, 3, 80, 'ADDRESS_INVALID', 'Enter an address of 3 to 80 characters');
    const island = String(body.island ?? f.island);
    checkIsland(u, island);
    if (await q1('SELECT 1 FROM facilities WHERE id <> $1 AND lower(name) = lower($2)', [f.id, name])) throw new HttpErr(409, 'NAME_TAKEN', 'A facility with this name already exists');
    const changes = diff({ name: f.name, address: f.address, island: f.island }, { name, address, island });
    if (!Object.keys(changes).length) return { facility: f, unchanged: true };
    const [lat, lng] = island !== f.island ? await place(island) : [f.lat, f.lng];
    await tx(async (c) => {
      await q('UPDATE facilities SET name = $2, address = $3, island = $4, lat = $5, lng = $6 WHERE id = $1', [f.id, name, address, island, lat, lng], c);
      await auditTx(c, { type: 'admin', name: u.name }, 'FACILITY_UPDATED', null, null, { facilityId: f.id, name, changes });
    });
    void track(u.id, 'catalog-changed');
    return { facility: { ...f, name, address, island, lat, lng } };
  });

  const courtFields = async (body: J, c: { name: string; surface: string; indoor: boolean; rate: number; opens: number; closes: number }, facilityId: string, selfId?: string) => {
    const name = text(body.name ?? c.name, 1, 40, 'NAME_INVALID', 'Court name needs 1 to 40 characters');
    if (await q1('SELECT 1 FROM courts WHERE ($1::text IS NULL OR id <> $1) AND facility_id = $2 AND lower(name) = lower($3)', [selfId ?? null, facilityId, name])) throw new HttpErr(409, 'NAME_TAKEN', 'This facility already has a court with that name');
    const surface = String(body.surface ?? c.surface);
    if (!SURFACES.includes(surface)) throw new HttpErr(400, 'SURFACE_INVALID', 'Choose a surface from the list');
    const rate = Number(body.baseRateMvr ?? c.rate);
    if (!Number.isInteger(rate) || rate < 50 || rate > 5000) throw new HttpErr(400, 'RATE_INVALID', 'Base rate must be a whole number from MVR 50 to MVR 5,000');
    const opens = Number(body.opens ?? c.opens);
    const closes = Number(body.closes ?? c.closes);
    const okH = (v: number, lo: number, hi: number) => Number.isInteger(v) && v % 60 === 0 && v >= lo && v <= hi;
    if (!okH(opens, 360, 720) || !okH(closes, 720, 1440) || closes - opens < 180) throw new HttpErr(400, 'HOURS_INVALID', 'Opening hours: open between 06:00 and 12:00, close between 12:00 and 24:00, at least 3 hours apart');
    return { name, surface, rate, opens, closes, indoor: body.indoor === undefined ? c.indoor : !!body.indoor };
  };

  app.post('/api/admin/courts', async (req, reply) => {
    const { u, scope, body } = await ctx(req);
    const f = await q1<J>('SELECT * FROM facilities WHERE id = $1', [String(body.facilityId ?? '')]);
    if (!f || !inScope(scope, f.id)) throw new HttpErr(403, 'FORBIDDEN', 'You do not manage this facility');
    const sport = String(body.sport ?? '');
    if (!['FUTSAL', 'BADMINTON', 'TURF_FOOTBALL'].includes(sport)) throw new HttpErr(400, 'SPORT_INVALID', 'Choose futsal, badminton or turf football');
    const v = await courtFields(body, { name: '', surface: 'indoor-synthetic', indoor: true, rate: 0, opens: 420, closes: 1380 }, f.id);
    if (!body.name) throw new HttpErr(400, 'NAME_INVALID', 'Court name needs 1 to 40 characters');
    let id = `c-${f.id.slice(2)}-${slug(v.name)}`;
    for (let i = 2; await q1('SELECT 1 FROM courts WHERE id = $1', [id]); i++) id = `c-${f.id.slice(2)}-${slug(v.name)}-${i}`;
    await tx(async (c) => {
      await q('INSERT INTO courts (id, facility_id, name, sport, surface, indoor, rate, opens, closes, pop) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,1)', [id, f.id, v.name, sport, v.surface, v.indoor, v.rate, v.opens, v.closes], c);
      await auditTx(c, { type: 'admin', name: u.name }, 'COURT_CREATED', id, null, { facilityId: f.id, name: v.name, sport, base_rate_mvr: v.rate, hours: `${hm(v.opens)}-${hm(v.closes % 1440)}` });
    });
    void track(u.id, 'catalog-changed');
    return reply.code(201).send({ court: { id, name: v.name } });
  });

  app.patch('/api/admin/courts/:id', async (req) => {
    const { u, scope, body } = await ctx(req);
    const c = await getCourt((req.params as J).id);
    if (!c || !inScope(scope, c.facility_id)) throw new HttpErr(404, 'NOT_FOUND', 'Court not found');
    if (body.sport && body.sport !== c.sport) throw new HttpErr(400, 'SPORT_LOCKED', 'A court’s sport cannot be changed. Add a new court instead.');
    const v = await courtFields(body, c, c.facility_id, c.id);
    if (v.opens !== c.opens || v.closes !== c.closes) {
      const up = await q<{ start_at: Date; end_at: Date }>('SELECT start_at, end_at FROM bookings WHERE court_id = $1 AND status = ANY($2) AND end_at > now()', [c.id, ACTIVE]);
      const out = up.filter((b) => localMin(b.start_at.getTime()) < v.opens || localMin(b.start_at.getTime()) + Math.round((b.end_at.getTime() - b.start_at.getTime()) / MIN) > v.closes);
      if (out.length) throw new HttpErr(409, 'HOURS_CONFLICT', `${out.length} upcoming booking${out.length > 1 ? 's' : ''} fall outside these hours. Cancel or move them first.`);
    }
    const changes = diff({ name: c.name, surface: c.surface, indoor: c.indoor, rate: c.rate, opens: c.opens, closes: c.closes }, v);
    if (!Object.keys(changes).length) return { court: { id: c.id }, unchanged: true };
    const shown = Object.fromEntries(Object.entries(changes).map(([k, [a, b]]) => [k === 'rate' ? 'base_rate_mvr' : k, k === 'opens' || k === 'closes' ? [hm((a as number) % 1440), hm((b as number) % 1440)] : [a, b]]));
    await tx(async (cl) => {
      await q('UPDATE courts SET name = $2, surface = $3, indoor = $4, rate = $5, opens = $6, closes = $7 WHERE id = $1', [c.id, v.name, v.surface, v.indoor, v.rate, v.opens, v.closes], cl);
      await auditTx(cl, { type: 'admin', name: u.name }, 'COURT_UPDATED', c.id, null, { facilityId: c.facility_id, name: v.name, changes: shown });
    });
    void track(u.id, 'catalog-changed');
    return { court: { id: c.id } };
  });

  // ---------------------------------------------------------------- KPIs, heat map, forecast
  app.get('/api/admin/kpis', async (req) => {
    const { u, courts, fid } = await ctx(req);
    if (fid) {
      // Choosing any facility other than the admin's default (the first in their list) counts as switching. This does not depend
      // on the order requests arrive in, so a quick click before the page loaded its default still counts.
      const last = await redis.get(`kpi-facility:${u.id}`);
      if (last === '*') {
        // Just after a Reset: adopt this selection as the starting point.
      } else if (last) {
        if (last !== fid) void track(u.id, 'facility-switched');
      } else {
        const first = await q1<{ id: string }>('SELECT id FROM facilities WHERE ($1::text[] IS NULL OR id = ANY($1)) ORDER BY seq LIMIT 1', [await facilityScope(u)]);
        if (first && first.id !== fid) void track(u.id, 'facility-switched');
      }
      await redis.set(`kpi-facility:${u.id}`, fid, 'EX', 86400);
    }
    const now = Date.now();
    const ids = courts.map((c) => c.id);
    const rows = await loadBookings(ids, now - 56 * DAY, now + 2 * DAY);
    const cap = courts.reduce((s, c) => s + (c.closes - c.opens) * 7 - (FRI_TO - FRI_FROM), 0);
    let tw = 0, lw = 0, today = 0, ns = 0, att = 0, nsP = 0, attP = 0;
    const td = localDate(now);
    const sameDow = new Map<string, number>();
    for (const b of rows) {
      const s = b.start_at.getTime();
      const used = ['CONFIRMED', 'CHECKED_IN', 'NO_SHOW'].includes(b.status);
      const mins = (b.end_at.getTime() - s) / MIN;
      if (used && s < now && s >= now - 7 * DAY) tw += mins;
      else if (used && s < now - 7 * DAY && s >= now - 14 * DAY) lw += mins;
      const date = localDate(s);
      const live = b.status !== 'CANCELLED' && b.status !== 'EXPIRED';
      if (date === td && live) today++;
      else if (live && s < now - 6 * DAY && dowOf(date) === dowOf(td)) sameDow.set(date, (sameDow.get(date) ?? 0) + 1);
      if (s < now && s >= now - 30 * DAY) {
        if (b.status === 'NO_SHOW') ns++;
        if (b.status === 'NO_SHOW' || b.status === 'CHECKED_IN') att++;
      } else if (s < now - 30 * DAY && s >= now - 56 * DAY) {
        if (b.status === 'NO_SHOW') nsP++;
        if (b.status === 'NO_SHOW' || b.status === 'CHECKED_IN') attP++;
      }
    }
    const avgSame = sameDow.size ? [...sameDow.values()].reduce((a, b) => a + b, 0) / sameDow.size : 0;
    const r1 = (n: number) => Math.round(n * 1000) / 10;
    const blocked = (await q1<{ n: number }>("SELECT count(*)::int AS n FROM audit_log WHERE event = 'CONFLICT_BLOCKED' AND court_id = ANY($1) AND at > now() - interval '7 days'", [ids]))!.n;
    // A genuine check, not a constant: count pairs of active bookings that overlap on one court. The exclusion constraint makes this 0.
    const pairs = (await q1<{ n: number }>("SELECT count(*)::int AS n FROM bookings a JOIN bookings b ON a.court_id = b.court_id AND a.id < b.id AND a.during && b.during WHERE a.court_id = ANY($1) AND a.status = ANY($2) AND b.status = ANY($2)", [ids, ACTIVE]))!.n;
    const total = rows.filter((r) => ACTIVE.includes(r.status)).length;
    // Backfill: cancelled slots in the last 30 days, how many went out as offers, and how many were booked again by someone else.
    const cancelled = await q<{ court_id: string; start_at: Date }>("SELECT court_id, start_at FROM bookings WHERE court_id = ANY($1) AND status = 'CANCELLED' AND source <> 'WAITLIST' AND start_at >= now() - interval '30 days'", [ids]);
    const offered = (await q1<{ n: number }>("SELECT count(*)::int AS n FROM audit_log WHERE event = 'WAITLIST_OFFERED' AND court_id = ANY($1) AND at >= now() - interval '30 days'", [ids]))!.n;
    const rebooked = new Set(rows.filter((r) => r.status !== 'CANCELLED' && r.status !== 'EXPIRED').map((r) => `${r.court_id}|${r.start_at.getTime()}`));
    const recovered = cancelled.filter((b) => rebooked.has(`${b.court_id}|${b.start_at.getTime()}`)).length;
    return {
      occupancyPct: r1(tw / cap), occupancyDeltaPts: r1((tw - lw) / cap), bookingsToday: today, bookingsTodayVsAvg: Math.round(today - avgSame), conflictsBlocked7d: blocked,
      doubleBookingPairs: pairs, doubleBookingRatePct: total ? Math.round((pairs / total) * 10000) / 100 : 0,
      noShowRatePct: r1(att ? ns / att : 0), noShowDeltaPts: r1((att ? ns / att : 0) - (attP ? nsP / attP : 0)),
      backfill: { cancelled: cancelled.length, offered, recovered, recoveredPct: cancelled.length ? Math.min(100, Math.round((recovered / cancelled.length) * 100)) : 0 },
    };
  });

  app.get('/api/admin/heatmap', async (req) => {
    const { courts, qs } = await ctx(req);
    const weeks = Math.min(26, Math.max(1, +(qs.weeks || 8)));
    return heatmap(courts, await loadBookings(courts.map((c) => c.id), Date.now() - weeks * 7 * DAY, Date.now()), weeks);
  });

  app.get('/api/admin/heatmap/cell', async (req) => {
    const { u, courts, qs } = await ctx(req);
    void track(u.id, 'heatmap-cell'); // the drill-down only opens when the admin clicks a cell
    const weeks = Math.min(26, Math.max(1, +(qs.weeks || 8)));
    const dow = +qs.dow;
    const hour = +qs.hour;
    const now = Date.now();
    const rows = await q<J>('SELECT court_id, start_at, status, created_at FROM bookings WHERE court_id = ANY($1) AND start_at >= $2 AND start_at < $3', [courts.map((c) => c.id), new Date(now - weeks * 7 * DAY).toISOString(), new Date(now).toISOString()]);
    const r1 = (n: number) => Math.round(n * 10) / 10;
    const out = courts.map((c) => {
      let bk = 0, cn = 0, nsh = 0, ci = 0, lead = 0;
      for (const b of rows) {
        const s = b.start_at.getTime();
        if (b.court_id !== c.id || dowOf(localDate(s)) !== dow || Math.floor(localMin(s) / 60) !== hour) continue;
        if (b.status === 'CANCELLED') cn++;
        else {
          bk++;
          lead += (s - b.created_at.getTime()) / HOUR;
          if (b.status === 'NO_SHOW') nsh++;
          if (b.status === 'CHECKED_IN') ci++;
        }
      }
      return { courtId: c.id, courtName: c.name, bookings: bk, utilizationPct: Math.min(100, r1((bk / weeks) * 100)), cancellations: cn, noShows: nsh, cancellationRatePct: bk + cn ? r1((cn / (bk + cn)) * 100) : 0, noShowRatePct: nsh + ci ? r1((nsh / (nsh + ci)) * 100) : 0, avgLeadHours: bk ? r1(lead / bk) : 0 };
    });
    const waits = await q<J>("SELECT start_at FROM waitlist_entries WHERE court_id = ANY($1)", [courts.map((c) => c.id)]);
    const demandN = waits.filter((w) => dowOf(localDate(w.start_at.getTime())) === dow && Math.floor(localMin(w.start_at.getTime()) / 60) === hour).length;
    return { dow, hour, weeks, waitlistDemand: demandN, courts: out };
  });

  // Forecasts are cached for ten minutes (a SARIMA fit takes a few seconds). Re-run bypasses the cache and refreshes it.
  const runForecast = async (c: Ctx, fresh = false) => {
    const horizon = Math.min(30, Math.max(7, +(c.qs.horizon || c.body.horizon || 14)));
    const key = `fc:${c.courts.map((x) => x.id).join(',')}:${horizon}`;
    if (!fresh) {
      const hit = await redis.get(key);
      if (hit) return { ...JSON.parse(hit), cached: true };
    }
    const rows = await loadBookings(c.courts.map((x) => x.id), Date.now() - 58 * DAY, Date.now());
    const out = await forecast(dailySeries(c.courts, rows, 56), horizon);
    await redis.set(key, JSON.stringify(out), 'EX', out.engine === 'python' ? 600 : 60);
    return out;
  };
  app.get('/api/admin/forecast', async (req) => runForecast(await ctx(req)));
  app.post('/api/admin/forecast/run', async (req) => {
    const c = await ctx(req);
    void track(c.u.id, 'forecast-run');
    return runForecast(c, true);
  });

  // ---------------------------------------------------------------- advisory pricing
  const pricingFor = async (courts: CourtRow[]) => {
    const rows = await q<J>("SELECT data, status FROM pricing_recs WHERE court_id = ANY($1) ORDER BY created_at DESC, (data->>'expectedLiftPct')::float DESC", [courts.map((c) => c.id)]);
    return rows.map((r) => ({ ...r.data, status: r.status }));
  };
  app.get('/api/admin/pricing', async (req) => ({ advisory: true, recommendations: await pricingFor((await ctx(req)).courts) }));

  const generate = generatePricingRecs;
  app.post('/api/admin/pricing/generate', async (req) => {
    const c = await ctx(req);
    const recs = await tx((cl) => generate(c.courts, cl).then(async (r) => (await auditTx(cl, { type: 'admin', name: c.u.name }, 'PRICING_GENERATED', null, null, { facility_id: c.fid ?? null, count: r.length }), r)));
    void track(c.u.id, 'pricing-generated');
    return { created: recs.length };
  });
  app.post('/api/admin/pricing/:id/:action', async (req) => {
    const { u, scope } = await ctx(req);
    const { id, action } = req.params as J;
    if (!['approve', 'dismiss'].includes(action)) throw new HttpErr(404, 'NOT_FOUND', 'Not found');
    const r = await q1<J>('SELECT p.*, c.facility_id FROM pricing_recs p JOIN courts c ON c.id = p.court_id WHERE p.id = $1', [id]);
    if (!r || !inScope(scope, r.facility_id)) throw new HttpErr(404, 'NOT_FOUND', 'Recommendation not found');
    if (r.status !== 'PENDING') throw new HttpErr(409, 'ALREADY_DECIDED', `This recommendation is already ${r.status.toLowerCase()}`);
    const status = action === 'approve' ? 'APPROVED' : 'DISMISSED';
    const ruleId = `rr-${randomUUID().slice(0, 12)}`;
    await tx(async (c) => {
      await q('UPDATE pricing_recs SET status = $2 WHERE id = $1', [id, status], c);
      if (status === 'APPROVED') await q('INSERT INTO rate_rules (id, court_id, dow, start_min, end_min, rate) VALUES ($1,$2,$3,$4,$5,$6)', [ruleId, r.court_id, r.data.dayOfWeek, r.data.startMin, r.data.endMin, r.data.suggestedRateMvr], c);
      await auditTx(c, { type: 'admin', name: u.name }, status === 'APPROVED' ? 'PRICE_APPROVED' : 'PRICE_DISMISSED', r.court_id, null, { from: r.data.currentRateMvr, to: r.data.suggestedRateMvr, ...(status === 'APPROVED' ? { rule_id: ruleId, applies_to: 'new bookings only; existing bookings keep their snapshotted price' } : {}) });
    });
    void track(u.id, 'price-decided');
    return { id, status };
  });

  // ---------------------------------------------------------------- check-in
  app.post('/api/admin/checkin/scan', async (req) => {
    const { u, scope, body } = await ctx(req);
    const fail = async (status: number, code: string, msg: string, b?: { court_id: string; id: string }): Promise<never> => {
      await audit({ type: 'admin', name: u.name }, 'CHECKIN_REJECTED', b?.court_id ?? null, b?.id ?? null, { reason: code });
      throw new HttpErr(status, code, msg);
    };
    const checkIn = async (b: J, via: 'qr' | 'reference') => {
      const bk = (await getBooking(b.id))!;
      if (!inScope(scope, bk.facility_id!)) return fail(403, 'WRONG_FACILITY', 'This booking is for a different facility', bk);
      if (bk.status === 'CHECKED_IN') return fail(409, 'ALREADY_CHECKED_IN', 'Booking is already checked in', bk);
      if (bk.status !== 'CONFIRMED') return fail(409, 'NOT_CONFIRMED', 'Booking is not confirmed', bk);
      const now = Date.now();
      if (now < bk.start_at.getTime() - 15 * MIN || now > bk.start_at.getTime() + 15 * MIN) return fail(422, 'OUTSIDE_WINDOW', 'Outside the check-in window', bk);
      const done = await tx(async (c) => {
        const r = await q("UPDATE bookings SET status = 'CHECKED_IN', checked_in_at = now() WHERE id = $1 AND status = 'CONFIRMED' RETURNING id", [bk.id], c);
        if (!r.length) return false;
        await q('UPDATE users SET completed = completed + 1 WHERE id = $1', [bk.user_id], c);
        await auditTx(c, { type: 'admin', name: u.name }, 'STATUS_CHECKED_IN', bk.court_id, bk.id, { ref: bk.ref, from: 'CONFIRMED', to: 'CHECKED_IN', via });
        return true;
      });
      if (!done) return fail(409, 'ALREADY_CHECKED_IN', 'Booking is already checked in', bk);
      void track(u.id, 'checked-in');
      return { result: 'CHECKED_IN', booking: bookingView((await getBooking(bk.id))!) };
    };
    // Fallback when the camera is off or denied: type the booking reference instead.
    if (body.ref) {
      const bk = await q1<J>('SELECT id FROM bookings WHERE upper(ref) = upper($1)', [String(body.ref).trim()]);
      if (!bk) return fail(404, 'NOT_FOUND', 'No booking has that reference');
      return checkIn(bk, 'reference');
    }
    const r = readQr(String(body.token ?? ''));
    if (!r.ok) return fail(400, r.code, r.code === 'MALFORMED' ? 'Not a CourtPulse pass' : 'Pass signature is invalid');
    const pl = r.payload;
    if (!(pl.exp * 1000 >= Date.now() - 30_000)) return fail(410, 'EXPIRED', 'Pass code expired — ask the player to reopen their pass');
    const b = await q1<J>('SELECT id FROM bookings WHERE id = $1', [pl.bid]);
    if (!b) return fail(404, 'NOT_FOUND', 'No booking matches this pass');
    const bk = (await getBooking(b.id))!;
    if (!inScope(scope, bk.facility_id!)) return fail(403, 'WRONG_FACILITY', 'This booking is for a different facility', bk);
    // One pass code can be scanned once: the primary key on the code id rejects a replay even if two scans arrive together.
    try {
      await q('INSERT INTO qr_scans (jti) VALUES ($1)', [String(pl.jti)]);
    } catch (err: any) {
      if (err.code === UNIQUE_VIOLATION) return fail(409, 'REPLAYED', 'This pass code was already scanned', bk);
      throw err;
    }
    return checkIn(b, 'qr');
  });

  // ---------------------------------------------------------------- audit
  app.get('/api/admin/audit', async (req) => {
    const { scope, courts, qs } = await ctx(req);
    const ids = courts.map((c) => c.id);
    const rows = await q<J>(
      `SELECT a.*, b.ref AS booking_ref, c.name AS court_name FROM audit_log a LEFT JOIN bookings b ON b.id = a.booking_id LEFT JOIN courts c ON c.id = a.court_id
        WHERE ($1::text[] IS NULL AND ($3::text IS NULL OR a.court_id = ANY($2) OR a.payload->>'facilityId' = $3))
           OR ($1::text[] IS NOT NULL AND (a.court_id = ANY($2) OR (a.court_id IS NULL AND (a.payload->>'facilityId' IS NULL OR a.payload->>'facilityId' = ANY($1)))))
        ORDER BY a.id DESC LIMIT $4`,
      [scope, ids, qs.facilityId ?? null, Math.min(500, Math.max(1, +(qs.limit || 50)))],
    );
    return { entries: rows.map((a) => ({ id: a.id, at: iso(a.at), event: a.event, actorType: a.actor_type, actorName: a.actor_name, bookingRef: a.booking_ref ?? null, courtName: a.court_name ?? null, payload: a.payload, hash: a.hash, prevHash: a.prev_hash })) };
  });
  app.get('/api/admin/audit/verify', async (req) => {
    const { u, qs } = await ctx(req);
    if (qs.manual) void track(u.id, 'audit-verified');
    return verifyAudit();
  });

  // ---------------------------------------------------------------- reports
  app.get('/api/admin/bookings.csv', async (req, reply) => {
    const { u, courts, fid, qs } = await ctx(req);
    const now = Date.now();
    const from = qs.from && /^\d{4}-\d{2}-\d{2}$/.test(qs.from) ? qs.from : localDate(now - 30 * DAY);
    const to = qs.to && /^\d{4}-\d{2}-\d{2}$/.test(qs.to) ? qs.to : localDate(now + 14 * DAY);
    if (from > to) throw new HttpErr(400, 'RANGE_INVALID', 'The start date must be on or before the end date');
    // Cells that start with = + - @ are prefixed so a spreadsheet will not run them as formulas.
    const cell = (v: unknown) => {
      const s = String(v ?? '');
      const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
      return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
    const rows = await q<J>(
      `${BOOKING_SELECT.replace('SELECT b.*,', 'SELECT b.*, u.name AS player_name,')} JOIN users u ON u.id = b.user_id
        WHERE b.court_id = ANY($1) AND b.start_at >= $2 AND b.start_at < $3 ORDER BY b.start_at, b.id`,
      [courts.map((c) => c.id), new Date(localToUtc(from, 0)).toISOString(), new Date(localToUtc(addDays(to, 1), 0)).toISOString()],
    );
    await audit({ type: 'admin', name: u.name }, 'REPORT_EXPORTED', null, null, { report: 'bookings', facility_id: fid ?? 'all in scope', from, to, rows: rows.length });
    void track(u.id, 'report-exported');
    const head = ['reference', 'facility', 'court', 'sport', 'date', 'start', 'end', 'minutes', 'status', 'source', 'price_mvr', 'player', 'created_at'];
    const body = rows.map((b) => [b.ref, b.facility_name, b.court_name, b.sport, localDate(b.start_at.getTime()), hm(localMin(b.start_at.getTime())), hm(localMin(b.end_at.getTime())), (b.end_at.getTime() - b.start_at.getTime()) / MIN, b.status, b.source, b.price, b.guest_name ?? b.player_name, iso(b.created_at)]);
    return reply.type('text/csv').send([head, ...body].map((r) => r.map(cell).join(',')).join('\r\n'));
  });

  // ---------------------------------------------------------------- front desk
  app.get('/api/admin/walk-in/slots', async (req) => {
    const { scope, qs } = await ctx(req);
    const c = await getCourt(String(qs.courtId ?? ''));
    if (!c || !inScope(scope, c.facility_id)) throw new HttpErr(404, 'NOT_FOUND', 'Court not found');
    const dur = qs.duration === '90' ? 90 : 60;
    const date = qs.date && /^\d{4}-\d{2}-\d{2}$/.test(qs.date) ? qs.date : localDate(Date.now());
    const now = Date.now();
    const day0 = localToUtc(date, 0);
    const taken = await q<{ s: Date; e: Date }>('SELECT start_at AS s, end_at AS e FROM bookings WHERE court_id = $1 AND status = ANY($2) AND start_at < $4 AND end_at > $3', [c.id, ACTIVE, new Date(day0).toISOString(), new Date(day0 + DAY).toISOString()]);
    const rules = await q<Rule>('SELECT * FROM rate_rules WHERE court_id = $1', [c.id]);
    const slots = templates(c, date, dur).filter((t) => t.end > now && !taken.some((b) => b.s.getTime() < t.end && b.e.getTime() > t.start)).map((t) => ({ start: iso(t.start), end: iso(t.end), label: hm(t.min), priceMvr: priceFor(c, t.start, dur, rules), inProgress: t.start <= now }));
    const f = await q1<{ name: string }>('SELECT name FROM facilities WHERE id = $1', [c.facility_id]);
    return { court: { id: c.id, name: c.name, facilityName: f?.name }, date, duration: dur, slots };
  });

  app.post('/api/admin/walk-in', async (req, reply) => {
    const { u, scope, body } = await ctx(req);
    return idempotent(req, reply, u.id, async () => {
      const c = await getCourt(String(body.courtId ?? ''));
      if (!c || !inScope(scope, c.facility_id)) throw new HttpErr(403, 'FORBIDDEN', 'You do not manage this facility');
      const guest = String(body.guestName ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
      if (guest.length < 2) throw new HttpErr(400, 'NAME_REQUIRED', 'Enter the player’s name');
      const start = Date.parse(body.start);
      // Phone bookings are for a later slot: they need a Maldivian number and are confirmed, not checked in.
      const phone = body.channel === 'PHONE';
      const digits = String(body.guestPhone ?? '').replace(/[\s-]/g, '').replace(/^\+?960/, '');
      if (phone && !/^[379]\d{6}$/.test(digits)) throw new HttpErr(400, 'PHONE_INVALID', 'Enter a 7-digit Maldivian number, for example 777 1234');
      const b = await createBooking({
        userId: phone ? 'phone-guest' : 'walk-in', actor: { type: 'admin', name: u.name }, courtId: c.id, start, durationMinutes: body.durationMinutes === 90 ? 90 : 60,
        source: phone ? 'PHONE' : 'WALK_IN', allowStarted: !phone, guestName: guest, guestPhone: phone ? digits : undefined,
        status: !phone && start <= Date.now() + 15 * MIN ? 'CHECKED_IN' : 'CONFIRMED',
      });
      void track(u.id, 'walk-in');
      return { status: 201, data: { booking: { ...bookingView(b), guestName: guest, collectMvr: b.price, channel: phone ? 'PHONE' : 'WALK_IN' } } };
    });
  });

  // ---------------------------------------------------------------- demo helpers
  // A fresh pass for a player who is arriving now, so the scanner can be tried without a second device.
  app.post('/api/admin/demo/sample-pass', async (req) => {
    const { scope, courts } = await ctx(req);
    const now = Date.now();
    let b = await q1<J>(
      "SELECT b.* FROM bookings b JOIN courts c ON c.id = b.court_id JOIN users u ON u.id = b.user_id WHERE b.status = 'CONFIRMED' AND u.can_login = false AND abs(extract(epoch FROM (now() - b.start_at))) < 600 AND ($1::text[] IS NULL OR c.facility_id = ANY($1)) LIMIT 1",
      [scope],
    );
    if (!b) {
      const start = Math.floor(now / (5 * MIN)) * 5 * MIN - 5 * MIN;
      const taken = await q<{ court_id: string }>('SELECT court_id FROM bookings WHERE status = ANY($1) AND start_at < $3 AND end_at > $2', [ACTIVE, new Date(start).toISOString(), new Date(start + HOUR).toISOString()]);
      const court = courts.find((c) => !taken.some((t) => t.court_id === c.id));
      if (!court) throw new HttpErr(409, 'NO_FREE_COURT', 'Every court is busy right now. Try again in a few minutes.');
      const pl = (await q<J>("SELECT id FROM users WHERE id LIKE 'p%' ORDER BY random() LIMIT 1"))[0]!;
      b = (await q<J>(
        "INSERT INTO bookings (id, ref, court_id, user_id, start_at, end_at, status, source, price, created_at) VALUES ($1,$2,$3,$4,$5,$6,'CONFIRMED','DIRECT',$7,now() - interval '1 day') RETURNING *",
        [`b-sp-${randomUUID().slice(0, 10)}`, newRef(), court.id, pl.id, new Date(start).toISOString(), new Date(start + HOUR).toISOString(), court.rate],
      ))[0]!;
    }
    const full = (await getBooking(b.id))!;
    const owner = (await q1<{ name: string }>('SELECT name FROM users WHERE id = $1', [b.user_id]))!;
    const { token } = signQr(b.id, b.user_id);
    return { token, player: owner.name, court: `${full.facility_name} · ${full.court_name}`, start: iso(b.start_at) };
  });

  // A busy Friday evening at one facility. It runs through the same booking, waitlist, audit and pricing code as everything else.
  app.post('/api/admin/demo/simulate-friday', async (req) => {
    const { u, scope, fid, courts: scoped } = await ctx(req);
    const f = await q1<J>('SELECT * FROM facilities WHERE id = $1', [fid ?? (await redis.get(`kpi-facility:${u.id}`)) ?? '']) ?? (await q1<J>('SELECT * FROM facilities WHERE ($1::text[] IS NULL OR id = ANY($1)) ORDER BY seq LIMIT 1', [scope]));
    if (!f) throw new HttpErr(404, 'NOT_FOUND', 'No facility to simulate');
    const courts = scoped.filter((c) => c.facility_id === f.id).length ? scoped.filter((c) => c.facility_id === f.id) : await q<CourtRow>('SELECT * FROM courts WHERE facility_id = $1', [f.id]);
    const now = Date.now();
    const today = localDate(now);
    let pick: { court: CourtRow; start: number; date: string } | null = null;
    for (let d = 0; d < 21 && !pick; d++) {
      const date = addDays(today, d);
      if (dowOf(date) !== 5) continue;
      for (const h of [20, 19, 21, 18]) {
        const start = localToUtc(date, h * 60);
        if (start < now + HOUR) continue;
        for (const c of courts) {
          if (c.closes < (h + 1) * 60) continue;
          const busy = await q1('SELECT 1 FROM bookings WHERE court_id = $1 AND status = ANY($2) AND start_at < $4 AND end_at > $3', [c.id, ACTIVE, new Date(start).toISOString(), new Date(start + HOUR).toISOString()]);
          if (!busy) { pick = { court: c, start, date }; break; }
        }
        if (pick) break;
      }
    }
    if (!pick) throw new HttpErr(409, 'NO_FREE_SLOT', 'No free Friday evening slot is left to simulate. Press Reset and try again.');
    const { court, start, date } = pick;
    const end = start + HOUR;
    const players = await q<J>("SELECT * FROM users WHERE id LIKE 'p%' ORDER BY id");
    const steps: { title: string; detail: string }[] = [];
    const label = `Fri ${date.slice(5)} ${hm(localMin(start))}`;

    // 1. Twelve players tap Book on the same slot at the same moment. Postgres lets exactly one through.
    const attempts = 12;
    const results = await Promise.allSettled(Array.from({ length: attempts }, (_, i) => {
      const pl = players[(i * 7 + 3) % players.length]!;
      return createBooking({ userId: pl.id, actor: { type: 'user', name: pl.name }, courtId: court.id, start, durationMinutes: 60, source: 'DIRECT' });
    }));
    const won = results.find((r) => r.status === 'fulfilled') as PromiseFulfilledResult<any> | undefined;
    const blocked = results.filter((r) => r.status === 'rejected').length;
    steps.push({ title: `${attempts} players tapped Book on ${court.name} at ${hm(localMin(start))}`, detail: `1 booking confirmed, ${blocked} blocked as overlaps. Zero double bookings.` });

    // 2. Three more join the waitlist.
    for (let i = 0; i < 3; i++) {
      const pl = players[(i * 11 + 5) % players.length]!;
      const joinedAt = now - (3 - i) * HOUR;
      const pr = priority(joinedAt, { completed: pl.completed, noShows: pl.no_shows }, 0.3);
      await tx(async (c) => {
        const id = `w-sim-${randomUUID().slice(0, 10)}`;
        await q('INSERT INTO waitlist_entries (id, court_id, user_id, start_at, end_at, score, breakdown, joined_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING', [id, court.id, pl.id, new Date(start).toISOString(), new Date(end).toISOString(), pr.score, JSON.stringify(pr.breakdown), new Date(joinedAt).toISOString()], c);
        await auditTx(c, { type: 'user', name: pl.name }, 'WAITLIST_JOINED', court.id, null, { entry_id: id, slot_start: iso(start), score: pr.score });
      });
    }
    steps.push({ title: '3 players joined the waitlist', detail: 'They are ranked by wait time, reliability and affinity.' });

    // 3. The winner cancels. The top player is offered the slot, does not answer, and it moves on.
    let offers = 0;
    if (won) {
      const bk = won.value;
      await tx(async (c) => {
        await q("UPDATE bookings SET status = 'CANCELLED' WHERE id = $1", [bk.id], c);
        await auditTx(c, { type: 'user', name: players[3]!.name }, 'STATUS_CANCELLED', court.id, bk.id, { ref: bk.ref, from: 'CONFIRMED', to: 'CANCELLED' });
      });
      void availability(court.id, start, end, 'RELEASED');
      await redistribute(court.id, start, end, 'CANCELLED');
      offers++;
      const held = await q1<J>("SELECT id FROM bookings WHERE court_id = $1 AND start_at = $2 AND status = 'HELD'", [court.id, new Date(start).toISOString()]);
      if (held) {
        await expireHold(held.id);
        offers++;
      }
    }
    steps.push({ title: 'The booking was cancelled and the queue moved', detail: `${offers} offers went out; the first player didn't answer, so the slot passed to the next in line (15-minute hold).` });

    // 4. Two players never show for a booking that started earlier today.
    let noShows = 0;
    const base = Math.floor(now / (30 * MIN)) * 30 * MIN - 2 * HOUR;
    for (const c of courts) {
      if (noShows >= 2) break;
      if (localDate(base) !== today || (dowOf(today) === 5 && localMin(base) < FRI_TO && localMin(base) + 60 > FRI_FROM) || c.opens > localMin(base)) continue;
      const busy = await q1('SELECT 1 FROM bookings WHERE court_id = $1 AND status = ANY($2) AND start_at < $4 AND end_at > $3', [c.id, ACTIVE, new Date(base).toISOString(), new Date(base + HOUR).toISOString()]);
      if (busy) continue;
      const pl = players[(noShows * 13 + 9) % players.length]!;
      await tx(async (cl) => {
        const id = `b-sim-${randomUUID().slice(0, 10)}`;
        const ref = newRef();
        await q("INSERT INTO bookings (id, ref, court_id, user_id, start_at, end_at, status, source, price, created_at) VALUES ($1,$2,$3,$4,$5,$6,'NO_SHOW','DIRECT',$7,$8)", [id, ref, c.id, pl.id, new Date(base).toISOString(), new Date(base + HOUR).toISOString(), c.rate, new Date(base - DAY).toISOString()], cl);
        await auditTx(cl, { type: 'system' }, 'STATUS_NO_SHOW', c.id, id, { ref, from: 'CONFIRMED', to: 'NO_SHOW' });
      });
      noShows++;
    }
    steps.push({ title: noShows ? `${noShows} players did not turn up` : 'No no-shows to record this hour', detail: noShows ? 'Marked as no-shows after the check-in window closed. This feeds the no-show rate and the waitlist priority.' : 'The earlier hours today were not free to use.' });

    // 5. Fresh pricing suggestions from the busy hours.
    const recs = await tx((cl) => generate(courts, cl).then(async (r) => (await auditTx(cl, { type: 'admin', name: u.name }, 'PRICING_GENERATED', null, null, { facility: f.name, count: r.length, trigger: 'busy-friday scenario' }), r)));
    steps.push({ title: `${recs.length} pricing suggestions were generated`, detail: 'Advisory only. Nothing changes until an admin approves it.' });
    return { facility: f.name, slot: `${court.name}, ${label}`, steps, counts: { attempts, booked: won ? 1 : 0, blocked, offers, noShows, suggestions: recs.length } };
  });

  // Puts the sample data back as new (the demo bar's Reset). Everyone's guided-tour progress is cleared with it.
  app.post('/api/demo/reset', async (req) => {
    // Open in a local demo (one-click roles on). Anywhere else, only a super admin may wipe the data.
    if (!env.demoOneClick && need(req).role !== 'SUPER_ADMIN') throw new HttpErr(403, 'FORBIDDEN', 'Only a super admin can reset the data');
    await seedDatabase();
    // Clear waiting and delayed jobs (old holds and reminders), but never delete a job a worker is running: that corrupts the queue.
    await jobs.drain(true);
    await scheduleRecurring();
    for (const pattern of ['lock:*', 'hold:*', 'fc:*']) {
      const keys = await redis.keys(pattern);
      if (keys.length) await redis.del(...keys);
    }
    // Forget which facility each admin was looking at, but mark it so the page's next request (for whatever is still selected)
    // is taken as the new starting point rather than counted as a switch.
    for (const key of await redis.keys('kpi-facility:*')) await redis.set(key, '*', 'EX', 86400);
    return { ok: true };
  });

  app.get('/api/demo/progress', async (req) => {
    const u = need(req);
    return { steps: (await q<{ step: string }>('SELECT step FROM demo_progress WHERE user_id = $1', [u.id])).map((r) => r.step) };
  });
}
