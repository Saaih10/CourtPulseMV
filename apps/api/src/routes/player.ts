import type { FastifyInstance } from 'fastify';
import { endSession, facilityScope, login, need, register, startSession } from '../auth.js';
import { q, q1 } from '../db.js';
import { env } from '../env.js';
import { redis } from '../events.js';
import { HttpErr } from '../format.js';
import { idempotent } from '../idempotency.js';
import { signQr, PASS_SECONDS } from '../qr.js';
import { DAY, J, MIN, dowOf, hm, iso, localDate, localToUtc } from '../time.js';
import { ACTIVE, BOOKING_SELECT, bookingView, cancelBooking, createBooking, getBooking } from '../domain/bookings.js';
import { CourtRow, getCourt, loadRules, priceFor, templates } from '../domain/pricing.js';
import { Candidate, Prefs, rank } from '../domain/recommend.js';
import { track } from '../domain/track.js';

const DEFAULT_PREFS: Prefs = { sport: null, window: 'any', maxPrice: null };

// Load tests register dozens of accounts from one address; they set RATE_LIMIT_SCALE to lift the per-route limits (default 1).
const RL_SCALE = Math.max(1, Number(process.env.RATE_LIMIT_SCALE ?? 1) || 1);

export async function playerRoutes(app: FastifyInstance) {
  // ---------------------------------------------------------------- auth
  app.get('/api/auth/me', async (req) => {
    const u = need(req);
    const fids = u.role === 'USER' ? [] : (await facilityScope(u)) ?? (await q<{ id: string }>('SELECT id FROM facilities')).map((r) => r.id);
    return { user: { id: u.id, email: u.email, name: u.name, role: u.role, completedCount: u.completed, noShowCount: u.no_shows, facilityIds: u.role === 'SUPER_ADMIN' ? [] : fids, region: u.region } };
  });
  app.post('/api/auth/login', { config: { rateLimit: { max: 30 * RL_SCALE, timeWindow: '1 minute' } } }, async (req, reply) => {
    const b = (req.body ?? {}) as J;
    const u = await login(String(b.email ?? ''), b.password == null ? null : String(b.password));
    startSession(app, reply, u.id);
    return { user: { email: u.email } };
  });
  app.post('/api/auth/register', { config: { rateLimit: { max: 20 * RL_SCALE, timeWindow: '1 minute' } } }, async (req, reply) => {
    const b = (req.body ?? {}) as J;
    const u = await register(String(b.name ?? ''), String(b.email ?? ''), String(b.password ?? ''));
    startSession(app, reply, u.id);
    return reply.code(201).send({ user: { email: u.email } });
  });
  app.post('/api/auth/logout', async (_req, reply) => {
    endSession(reply);
    return { ok: true };
  });

  app.get('/api/notifications', async (req) => {
    const u = need(req);
    const rows = await q<J>('SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 60', [u.id]);
    return { simulated: !env.resendKey, notifications: rows.map((n) => ({ id: n.id, at: iso(n.created_at), channel: n.channel, kind: n.kind, to: n.to_addr, subject: n.subject, body: n.body, status: n.status, sendAt: n.send_at ? iso(n.send_at) : null })) };
  });

  const prefsOf = async (id: string): Promise<Prefs> => {
    const r = await q1<J>('SELECT * FROM preferences WHERE user_id = $1', [id]);
    return r ? { sport: r.sport, window: r.time_window, maxPrice: r.max_price } : DEFAULT_PREFS;
  };
  app.get('/api/preferences', async (req) => ({ preferences: await prefsOf(need(req).id) }));
  app.put('/api/preferences', async (req) => {
    const u = need(req);
    const b = (req.body ?? {}) as J;
    const sport = b.sport ?? null;
    const win = b.window ?? 'any';
    const max = b.maxPrice == null || b.maxPrice === '' ? null : Number(b.maxPrice);
    if (sport !== null && !['FUTSAL', 'BADMINTON', 'TURF_FOOTBALL'].includes(sport)) throw new HttpErr(400, 'SPORT_INVALID', 'Choose futsal, badminton or turf football');
    if (!['any', 'morning', 'afternoon', 'evening'].includes(win)) throw new HttpErr(400, 'WINDOW_INVALID', 'Choose morning, afternoon, evening or any time');
    if (max !== null && (!Number.isFinite(max) || max < 50 || max > 5000)) throw new HttpErr(400, 'PRICE_INVALID', 'Budget must be between MVR 50 and 5,000');
    await q('INSERT INTO preferences (user_id, sport, time_window, max_price) VALUES ($1,$2,$3,$4) ON CONFLICT (user_id) DO UPDATE SET sport = EXCLUDED.sport, time_window = EXCLUDED.time_window, max_price = EXCLUDED.max_price', [u.id, sport, win, max]);
    return { preferences: { sport, window: win, maxPrice: max } };
  });

  // ---------------------------------------------------------------- courts
  app.get('/api/courts', async (req) => {
    const qs = req.query as J;
    const date = qs.date && /^\d{4}-\d{2}-\d{2}$/.test(qs.date) ? qs.date : localDate(Date.now());
    const lat = qs.lat != null ? Number(qs.lat) : undefined;
    const lng = qs.lng != null ? Number(qs.lng) : undefined;
    const geo = Number.isFinite(lat) && Number.isFinite(lng);
    const params: unknown[] = [];
    const where: string[] = [];
    const add = (v: unknown) => (params.push(v), `$${params.length}`);
    if (qs.sport) where.push(`c.sport = ${add(qs.sport)}`);
    if (qs.island) where.push(`f.island = ${add(qs.island)}`);
    if (qs.q) where.push(`(f.name || ' ' || c.name) ILIKE ${add(`%${String(qs.q).slice(0, 60)}%`)}`);
    const dist = geo ? `round((ST_Distance(f.geo, ST_SetSRID(ST_MakePoint(${add(lng)}, ${add(lat)}), 4326)::geography) / 1000)::numeric, 2)::float` : 'NULL::float';
    if (geo && qs.radiusKm) where.push(`ST_DWithin(f.geo, ST_SetSRID(ST_MakePoint(${add(lng)}, ${add(lat)}), 4326)::geography, ${add(Number(qs.radiusKm) * 1000)})`);
    const courts = await q<CourtRow & { facility_name: string; island: string; lat: number; lng: number; distance: number | null }>(
      `SELECT c.*, f.name AS facility_name, f.island, f.lat, f.lng, ${dist} AS distance FROM courts c JOIN facilities f ON f.id = c.facility_id ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY distance NULLS FIRST, f.name, c.name`,
      params,
    );
    // Open slots left that day: one query for the day's active bookings, then count free templates per court.
    const from = localToUtc(date, 0) - DAY;
    const to = localToUtc(date, 0) + 2 * DAY;
    const taken = await q<{ court_id: string; s: Date; e: Date }>('SELECT court_id, start_at AS s, end_at AS e FROM bookings WHERE status = ANY($1) AND start_at < $3 AND end_at > $2', [ACTIVE, new Date(from).toISOString(), new Date(to).toISOString()]);
    const byCourt = new Map<string, { s: number; e: number }[]>();
    for (const t of taken) (byCourt.get(t.court_id) ?? byCourt.set(t.court_id, []).get(t.court_id)!).push({ s: t.s.getTime(), e: t.e.getTime() });
    const now = Date.now();
    return {
      date,
      courts: courts.map((c) => ({
        id: c.id, name: c.name, facilityId: c.facility_id, facilityName: c.facility_name, island: c.island, sport: c.sport, surface: c.surface, indoor: c.indoor,
        baseRateMvr: c.rate, lat: c.lat, lng: c.lng, distanceKm: c.distance,
        openSlots: templates(c, date, 60).filter((t) => t.start > now && !(byCourt.get(c.id) ?? []).some((b) => b.s < t.end && b.e > t.start)).length,
      })),
    };
  });

  app.get('/api/courts/:id/availability', async (req) => {
    const { id } = req.params as J;
    const qs = req.query as J;
    const c = await getCourt(id);
    if (!c) throw new HttpErr(404, 'NOT_FOUND', 'Court not found');
    const date = qs.date && /^\d{4}-\d{2}-\d{2}$/.test(qs.date) ? qs.date : localDate(Date.now());
    const dur = qs.duration === '90' ? 90 : 60;
    const now = Date.now();
    const tpl = templates(c, date, dur);
    const day0 = localToUtc(date, 0);
    const [bookings, waits, rules, facility] = await Promise.all([
      q<{ id: string; user_id: string; status: string; s: Date; e: Date }>('SELECT id, user_id, status, start_at AS s, end_at AS e FROM bookings WHERE court_id = $1 AND status = ANY($2) AND start_at < $4 AND end_at > $3', [c.id, ACTIVE, new Date(day0).toISOString(), new Date(day0 + DAY).toISOString()]),
      q<{ s: Date; e: Date; n: number }>("SELECT start_at AS s, end_at AS e, count(*)::int AS n FROM waitlist_entries WHERE court_id = $1 AND status = 'WAITING' AND start_at >= $2 AND start_at < $3 GROUP BY 1, 2", [c.id, new Date(day0).toISOString(), new Date(day0 + DAY).toISOString()]),
      loadRules(c.id),
      q1<{ name: string }>('SELECT name FROM facilities WHERE id = $1', [c.facility_id]),
    ]);
    const locks = tpl.length ? await redis.mget(tpl.map((t) => `lock:${c.id}:${t.start}`)) : [];
    const uid = req.account?.id;
    const slots = tpl.map((t, i) => {
      const b = bookings.find((x) => x.s.getTime() < t.end && x.e.getTime() > t.start);
      const mine = !!b && !!uid && b.user_id === uid;
      const lock = locks[i];
      let state = 'AVAILABLE';
      if (t.start <= now) state = 'EXPIRED';
      else if (b) state = b.status === 'HELD' ? (mine ? 'HELD_BY_YOU' : 'HELD') : mine ? 'YOURS' : 'BOOKED';
      else if (lock) state = lock === uid ? 'LOCKED_BY_YOU' : 'LOCKED';
      const wc = waits.find((w) => w.s.getTime() === t.start && w.e.getTime() === t.end)?.n ?? 0;
      return { start: iso(t.start), end: iso(t.end), label: hm(t.min), durationMin: dur, state, priceMvr: priceFor(c, t.start, dur, rules), waitlistCount: wc, ...(mine ? { bookingId: b!.id } : {}) };
    });
    return { court: { id: c.id, name: c.name, facilityId: c.facility_id, facilityName: facility?.name, sport: c.sport, surface: c.surface, indoor: c.indoor }, date, duration: dur, slots, syncedAt: iso(now) };
  });

  app.post('/api/locks', async (req) => {
    const u = need(req);
    const b = (req.body ?? {}) as J;
    const start = Date.parse(b.start);
    if (typeof b.courtId !== 'string' || !Number.isFinite(start)) throw new HttpErr(400, 'INVALID_SLOT', 'Choose a valid slot');
    // A short soft lock while someone is checking out: the key expires on its own after two minutes.
    await redis.set(`lock:${b.courtId}:${start}`, u.id, 'EX', 120);
    return { ok: true };
  });
  app.delete('/api/locks', async (req) => {
    const u = need(req);
    const b = (req.body ?? req.query ?? {}) as J;
    const key = `lock:${b.courtId}:${Date.parse(b.start)}`;
    if ((await redis.get(key)) === u.id) await redis.del(key);
    return { ok: true };
  });

  // ---------------------------------------------------------------- recommendations
  app.get('/api/recommendations', async (req) => {
    const qs = req.query as J;
    const date = qs.date && /^\d{4}-\d{2}-\d{2}$/.test(qs.date) ? qs.date : localDate(Date.now());
    const [hh, mi] = String(qs.time || '20:00').split(':').map(Number) as [number, number];
    const dur = qs.duration === '90' ? 90 : 60;
    const start = localToUtc(date, hh * 60 + mi);
    const end = start + dur * MIN;
    const lat = qs.lat != null ? Number(qs.lat) : undefined;
    const lng = qs.lng != null ? Number(qs.lng) : undefined;
    const params: unknown[] = [];
    const where: string[] = [];
    const add = (v: unknown) => (params.push(v), `$${params.length}`);
    if (qs.sport) where.push(`c.sport = ${add(qs.sport)}`);
    if (qs.island) where.push(`f.island = ${add(qs.island)}`);
    const geo = Number.isFinite(lat) && Number.isFinite(lng);
    const dist = geo ? `round((ST_Distance(f.geo, ST_SetSRID(ST_MakePoint(${add(lng)}, ${add(lat)}), 4326)::geography) / 1000)::numeric, 2)::float` : 'NULL::float';
    const pool = await q<CourtRow & { facility_name: string; island: string; lat: number; lng: number; distance: number | null }>(
      `SELECT c.*, f.name AS facility_name, f.island, f.lat, f.lng, ${dist} AS distance FROM courts c JOIN facilities f ON f.id = c.facility_id ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`,
      params,
    );
    const dayStart = localToUtc(date, 0);
    const taken = await q<{ court_id: string; s: Date; e: Date }>('SELECT court_id, start_at AS s, end_at AS e FROM bookings WHERE status = ANY($1) AND start_at < $3 AND end_at > $2', [ACTIVE, new Date(dayStart).toISOString(), new Date(dayStart + DAY).toISOString()]);
    const free = (cid: string, s: number, e: number) => !taken.some((t) => t.court_id === cid && t.s.getTime() < e && t.e.getTime() > s);
    const now = Date.now();
    const cands: Candidate[] = [];
    for (const c of pool) {
      const tpl = templates(c, date, dur);
      const ok = tpl.some((t) => t.start === start) && start > now && free(c.id, start, end);
      let alt: string | null = null;
      if (!ok) {
        const a = tpl.filter((t) => Math.abs(t.min - (hh * 60 + mi)) <= 180 && t.start > now && free(c.id, t.start, t.end)).sort((x, y) => Math.abs(x.min - (hh * 60 + mi)) - Math.abs(y.min - (hh * 60 + mi)))[0];
        alt = a ? hm(a.min) : null;
      }
      if (!ok && !alt) continue;
      cands.push({ courtId: c.id, courtName: c.name, facilityId: c.facility_id, facilityName: c.facility_name, island: c.island, sport: c.sport, surface: c.surface, indoor: c.indoor, lat: c.lat, lng: c.lng, distanceKm: c.distance, available: ok, alternativeStart: alt, priceMvr: priceFor(c, start, dur, await loadRules(c.id)), rate: c.rate, pop: Number(c.pop) });
    }
    const ranked = await rank(req.account?.id ?? null, cands, req.account ? await prefsOf(req.account.id) : DEFAULT_PREFS, { dow: dowOf(date), hour: hh });
    const by = new Map(ranked.scores.map((s) => [s.courtId, s]));
    const results = cands
      .map((c) => ({ courtId: c.courtId, courtName: c.courtName, facilityId: c.facilityId, facilityName: c.facilityName, island: c.island, sport: c.sport, surface: c.surface, indoor: c.indoor, lat: c.lat, lng: c.lng, distanceKm: c.distanceKm, available: c.available, alternativeStart: c.alternativeStart, priceMvr: c.priceMvr, score: by.get(c.courtId)?.score ?? 0, reasons: by.get(c.courtId)?.reasons ?? [] }))
      .sort((a, b) => b.score - a.score);
    return { engine: ranked.engine, modelVersion: ranked.modelVersion, requested: { start: iso(start), end: iso(end), durationMin: dur }, results };
  });

  // ---------------------------------------------------------------- bookings
  app.get('/api/bookings', async (req) => {
    const u = need(req);
    return { bookings: (await q<any>(`${BOOKING_SELECT} WHERE b.user_id = $1 ORDER BY b.start_at DESC LIMIT 200`, [u.id])).map(bookingView) };
  });

  app.post('/api/bookings', { config: { rateLimit: { max: 600 * RL_SCALE, timeWindow: '1 minute' } } }, async (req, reply) => {
    const u = need(req);
    const b = (req.body ?? {}) as J;
    return idempotent(req, reply, u.id, async () => {
      const row = await createBooking({ userId: u.id, actor: { type: 'user', name: u.name }, courtId: String(b.courtId ?? ''), start: Date.parse(b.start), durationMinutes: b.durationMinutes === 90 ? 90 : 60, source: 'DIRECT', enforceCap: true });
      void track(u.id, 'booked');
      return { status: 201, data: { booking: bookingView(row) } };
    });
  });

  app.post('/api/bookings/:id/cancel', async (req, reply) => {
    const u = need(req);
    const { id } = req.params as J;
    return idempotent(req, reply, u.id, async () => {
      const b = await getBooking(id);
      if (!b || b.user_id !== u.id) throw new HttpErr(404, 'NOT_FOUND', 'Booking not found');
      await cancelBooking(b, u.name);
      void track(u.id, 'cancelled');
      return { status: 200, data: { booking: bookingView((await getBooking(id))!) } };
    });
  });

  app.get('/api/bookings/:id/qr', async (req) => {
    const u = need(req);
    const b = await getBooking((req.params as J).id);
    if (!b || b.user_id !== u.id || b.status !== 'CONFIRMED') throw new HttpErr(409, 'NOT_CHECKABLE', 'This booking has no active pass');
    const { token, payload } = signQr(b.id, u.id);
    if (!(req.query as J).auto) void track(u.id, 'pass-opened'); // the pass that pops up right after booking does not count; opening it yourself does
    return { token, expiresAt: iso(payload.exp * 1000), refreshAfterSeconds: Math.min(60, PASS_SECONDS), checkInOpensAt: iso(b.start_at.getTime() - 15 * MIN), checkInClosesAt: iso(b.start_at.getTime() + 15 * MIN) };
  });

  const calendarFields = async (id: string, userId: string) => {
    const b = await getBooking(id);
    if (!b || b.user_id !== userId) throw new HttpErr(404, 'NOT_FOUND', 'Booking not found');
    const f = (await q1<J>('SELECT * FROM facilities WHERE id = $1', [b.facility_id]))!;
    const fmt = (t: Date) => t.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    return { b, f, fmt };
  };
  app.get('/api/bookings/:id/ics', async (req, reply) => {
    const u = need(req);
    const { b, f, fmt } = await calendarFields((req.params as J).id, u.id);
    const esc = (v: string) => v.replace(/[\\;,]/g, (x) => `\\${x}`);
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//CourtPulse MV//EN', 'BEGIN:VEVENT', `UID:${b.id}@courtpulse.mv`, `DTSTAMP:${fmt(new Date())}`, `DTSTART:${fmt(b.start_at)}`, `DTEND:${fmt(b.end_at)}`, `SUMMARY:${esc(`${b.court_name} · ${b.facility_name}`)}`, `LOCATION:${esc(`${f.name}, ${f.address}`)}`, `DESCRIPTION:${esc(`CourtPulse booking ${b.ref}`)}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    return reply.type('text/calendar').send(ics);
  });
  app.get('/api/bookings/:id/calendar-links', async (req) => {
    const u = need(req);
    const { b, f, fmt } = await calendarFields((req.params as J).id, u.id);
    const sport = b.sport === 'BADMINTON' ? 'Badminton' : b.sport === 'FUTSAL' ? 'Futsal' : 'Turf football';
    const params = new URLSearchParams({ action: 'TEMPLATE', text: `${sport} · ${b.court_name}`, dates: `${fmt(b.start_at)}/${fmt(b.end_at)}`, details: `CourtPulse booking ${b.ref} at ${f.name}.`, location: `${f.name}, ${f.address}`, ctz: 'Indian/Maldives' });
    return { google: `https://calendar.google.com/calendar/render?${params}`, ics: `/api/bookings/${b.id}/ics` };
  });
}
