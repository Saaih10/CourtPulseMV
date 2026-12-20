/* eslint-disable @typescript-eslint/no-explicit-any */
import { priority } from './waitlist';
import { createBooking } from './bookings';
import { slotTimeline } from './timeline';
import { simulateBusyFriday } from './scenario';
import { DAY, HOUR, J, MIN, dowOf, hm, iso, localDate, localMin, localToUtc, sha256 } from './core';
import { COURTS, Court, FAC, FRI_FROM, FRI_TO, ISLAND_CENTER, PLAYERS, REGIONS, RegionId, SURFACES, courtById, facById, regionOf } from './catalog';
import { sweepNoShows } from './noshow';
import { ACCOUNTS, Booking, DEFAULT_PREFS, Entry, HttpErr, ME, S, ACTIVE, audit, bumpStat, fmtWhen, inScope, index, me, need, needAdmin, notify, overlaps, pushB, ref, regionAdmin, scopeOf, track, uid, verifyAudit } from './state';
import { availability } from './events';
import { bookingView, dist, priceFor, templates } from './views';
import { expireHold, playerOf, redistribute } from './waitlist';
import { facilityCourts, heatmap } from './analytics';
import { forecast } from './forecast';
import { generatePricing } from './pricing';
import { QR_SECRET, b64, signQr, unb64 } from './qr';

// ---------------------------------------------------------------- router
const MAX_FAILS = 5;
const DEMO_PASSWORD = 'demo1234';
const IDEMPOTENT = [/^\/api\/bookings$/, /^\/api\/bookings\/[^/]+\/cancel$/, /^\/api\/waitlist\/[^/]+\/claim$/, /^\/api\/admin\/walk-in$/];

/**
 * Idempotency: a POST to a booking, cancel, claim or walk-in endpoint may carry an Idempotency-Key.
 * Repeating the same key with the same body replays the first success instead of acting twice;
 * the same key with a different body is rejected. Keys are scoped to the signed-in account.
 */
export async function handle(method: string, url: URL, body: J, idemKey?: string): Promise<[number, J | string, boolean?]> {
  const p = url.pathname.replace(/\/$/, '');
  if (!idemKey || method !== 'POST' || !IDEMPOTENT.some((re) => re.test(p))) return route(method, url, body);
  const k = `${S.session ?? 'anon'}|${p}|${idemKey}`;
  const fp = JSON.stringify(body);
  const hit = S.idem.get(k);
  if (hit) {
    if (hit.fp !== fp) throw new HttpErr(422, 'IDEMPOTENCY_KEY_REUSED', 'That idempotency key was already used with a different request');
    return [hit.status, hit.data as J, true];
  }
  const [status, data] = await route(method, url, body);
  if (status < 300) S.idem.set(k, { fp, status, data });
  return [status, data, false];
}

async function route(method: string, url: URL, body: J): Promise<[number, J | string]> {
  const p = url.pathname.replace(/\/$/, '');
  const q = Object.fromEntries(url.searchParams);
  const m = (re: RegExp) => p.match(re);
  let mm: RegExpMatchArray | null;
  sweepNoShows(); // the scheduled job, run lazily so it behaves the same with or without a timer

  // auth
  if (p === '/api/auth/me') {
    const u = need();
    return [200, { user: { id: u.id, email: u.email, name: u.name, role: u.role, completedCount: ME.completed, noShowCount: ME.noShows, facilityIds: u.facilities, region: u.region } }];
  }
  const startSession = (email: string, registered: boolean) => {
    S.session = email;
    ME.id = ACCOUNTS[email]!.id;
    ME.name = ACCOUNTS[email]!.name;
    ME.email = email;
    const st = S.stats.get(ME.id);
    ME.completed = st ? st.completed : registered ? 0 : 22; // a new account has no show-up history yet
    ME.noShows = st ? st.noShows : 0;
  };
  if (p === '/api/auth/login' && method === 'POST') {
    const email = String(body.email ?? '').trim().toLowerCase();
    // One message for "no such account" and "wrong password", so the form can't be used to find accounts.
    const bad = () => new HttpErr(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
    const fail = S.loginFails.get(email);
    if (fail && fail.n >= MAX_FAILS && fail.until > Date.now()) throw new HttpErr(429, 'TOO_MANY_ATTEMPTS', 'Too many failed sign-ins. Try again in a few minutes.');
    const acct = ACCOUNTS[email];
    if (!acct) throw bad();
    const cred = S.creds.get(email);
    const given = body.password == null ? null : String(body.password);
    // Created accounts always need their password. The built-in sample accounts also sign in with one click (no password).
    const ok = cred ? given != null && sha256(cred.salt + given) === cred.hash : given == null || given === DEMO_PASSWORD;
    if (!ok) {
      S.loginFails.set(email, { n: (fail && fail.until > Date.now() ? fail.n : 0) + 1, until: Date.now() + 5 * MIN });
      throw bad();
    }
    S.loginFails.delete(email);
    startSession(email, !!cred);
    return [200, { user: { email } }];
  }
  if (p === '/api/auth/register' && method === 'POST') {
    const name = String(body.name ?? '').trim().replace(/\s+/g, ' ');
    const email = String(body.email ?? '').trim().toLowerCase();
    const password = String(body.password ?? '');
    if (name.length < 2 || name.length > 60) throw new HttpErr(400, 'NAME_INVALID', 'Enter your name (2 to 60 characters)');
    if (email.length > 80 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new HttpErr(400, 'EMAIL_INVALID', 'Enter a valid email address');
    if (password.length < 8 || password.length > 100 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) throw new HttpErr(400, 'PASSWORD_WEAK', 'Use at least 8 characters with a letter and a number');
    if (ACCOUNTS[email]) throw new HttpErr(409, 'EMAIL_TAKEN', 'An account with this email already exists. Sign in instead.');
    const salt = uid();
    ACCOUNTS[email] = { id: `u-${uid()}`, role: 'USER', name, region: null };
    S.creds.set(email, { salt, hash: sha256(salt + password) });
    startSession(email, true);
    notify(ACCOUNTS[email]!.id, 'WELCOME', 'Welcome to CourtPulse', `Hi ${name}, your account is ready. Find a court, book a slot, and show your QR pass at the desk.`);
    return [201, { user: { email } }];
  }
  if (p === '/api/notifications') {
    need();
    return [200, { simulated: true, notifications: S.notices.filter((n) => n.userId === ME.id).sort((a, b) => b.at - a.at).slice(0, 60).map((n) => ({ ...n, at: iso(n.at), sendAt: n.sendAt ? iso(n.sendAt) : null })) }];
  }
  if (p === '/api/preferences') {
    need();
    if (method === 'PUT') {
      const sport = body.sport ?? null;
      const win = body.window ?? 'any';
      const max = body.maxPrice == null || body.maxPrice === '' ? null : Number(body.maxPrice);
      if (sport !== null && !['FUTSAL', 'BADMINTON', 'TURF_FOOTBALL'].includes(sport)) throw new HttpErr(400, 'SPORT_INVALID', 'Choose futsal, badminton or turf football');
      if (!['any', 'morning', 'afternoon', 'evening'].includes(win)) throw new HttpErr(400, 'WINDOW_INVALID', 'Choose morning, afternoon, evening or any time');
      if (max !== null && (!Number.isFinite(max) || max < 50 || max > 5000)) throw new HttpErr(400, 'PRICE_INVALID', 'Budget must be between MVR 50 and 5,000');
      S.prefs.set(ME.id, { sport, window: win, maxPrice: max });
    }
    return [200, { preferences: S.prefs.get(ME.id) ?? DEFAULT_PREFS }];
  }
  if (p === '/api/auth/logout') {
    S.session = null;
    return [200, { ok: true }];
  }

  // discovery
  if (p === '/api/courts') {
    const date = q.date || localDate(Date.now());
    const lat = q.lat ? +q.lat : undefined;
    const lng = q.lng ? +q.lng : undefined;
    const list = COURTS.filter((c) => {
      const f = facById.get(c.facilityId)!;
      if (q.sport && c.sport !== q.sport) return false;
      if (q.island && f.island !== q.island) return false;
      if (q.q && !`${f.name} ${c.name}`.toLowerCase().includes(q.q.toLowerCase())) return false;
      const d = dist(lat, lng, f);
      if (q.radiusKm && d != null && d > +q.radiusKm) return false;
      return true;
    }).map((c) => {
      const f = facById.get(c.facilityId)!;
      const open = templates(c, date, 60).filter((t) => t.start > Date.now() && !overlaps(c.id, t.start, t.end)).length;
      return { id: c.id, name: c.name, facilityId: f.id, facilityName: f.name, island: f.island, sport: c.sport, surface: c.surface, indoor: c.indoor, baseRateMvr: c.rate, lat: f.lat, lng: f.lng, distanceKm: dist(lat, lng, f), openSlots: open };
    });
    list.sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0) || a.facilityName.localeCompare(b.facilityName) || a.name.localeCompare(b.name));
    return [200, { date, courts: list }];
  }
  if ((mm = m(/^\/api\/courts\/([^/]+)\/availability$/))) {
    const c = courtById.get(mm[1]!);
    if (!c) throw new HttpErr(404, 'NOT_FOUND', 'Court not found');
    const date = q.date || localDate(Date.now());
    const dur = q.duration === '90' ? 90 : 60;
    const u = me();
    const now = Date.now();
    const slots = templates(c, date, dur).map((t) => {
      const b = overlaps(c.id, t.start, t.end);
      const mine = !!b && !!u && b.userId === ME.id;
      const lock = S.locks.get(`${c.id}|${t.start}`);
      let state = 'AVAILABLE';
      if (t.start <= now) state = 'EXPIRED';
      else if (b) state = b.status === 'HELD' ? (mine ? 'HELD_BY_YOU' : 'HELD') : mine ? 'YOURS' : 'BOOKED';
      else if (lock && lock.until > now) state = lock.userId === ME.id ? 'LOCKED_BY_YOU' : 'LOCKED';
      const wc = S.entries.filter((e) => e.courtId === c.id && e.status === 'WAITING' && e.start === t.start && e.end === t.end).length;
      return { start: iso(t.start), end: iso(t.end), label: hm(t.min), durationMin: dur, state, priceMvr: priceFor(c, t.start, dur), waitlistCount: wc, ...(mine ? { bookingId: b!.id } : {}) };
    });
    // Another player "checking out" one open evening slot, so the live lock state is visible.
    const evening = slots.find((s) => s.state === 'AVAILABLE' && s.label >= '18:00');
    if (evening && Math.abs(c.id.length + date.length) % 3 === 0) evening.state = 'LOCKED';
    return [200, { court: { id: c.id, name: c.name, facilityId: c.facilityId, facilityName: facById.get(c.facilityId)!.name, sport: c.sport, surface: c.surface, indoor: c.indoor }, date, duration: dur, slots, syncedAt: iso(now) }];
  }
  if (p === '/api/recommendations') {
    const date = q.date || localDate(Date.now());
    const [hh, mi] = (q.time || '20:00').split(':').map(Number) as [number, number];
    const startMin = hh * 60 + mi;
    const dur = q.duration === '90' ? 90 : 60;
    const start = localToUtc(date, startMin);
    const end = start + dur * MIN;
    const lat = q.lat ? +q.lat : undefined;
    const lng = q.lng ? +q.lng : undefined;
    const pool = COURTS.filter((c) => (!q.sport || c.sport === q.sport) && (!q.island || facById.get(c.facilityId)!.island === q.island));
    const prices = pool.map((c) => c.rate).sort((a, b) => a - b);
    const med = prices[Math.floor(prices.length / 2)] ?? 1;
    const dow = dowOf(date);
    const pref = (S.session && S.prefs.get(ME.id)) || DEFAULT_PREFS;
    const results = pool
      .map((c) => {
        const f = facById.get(c.facilityId)!;
        const ok = templates(c, date, dur).some((t) => t.start === start) && start > Date.now() && !overlaps(c.id, start, end);
        let alt: string | null = null;
        if (!ok) {
          const a = templates(c, date, dur)
            .filter((t) => Math.abs(t.min - startMin) <= 180 && t.start > Date.now() && !overlaps(c.id, t.start, t.end))
            .sort((x, y) => Math.abs(x.min - startMin) - Math.abs(y.min - startMin))[0];
          alt = a ? hm(a.min) : null;
        }
        if (!ok && !alt) return null;
        const d = dist(lat, lng, f);
        const habit = c.id === 'c-arena-2' && dow === 2 && hh === 20;
        const familiar = c.facilityId === 'f-arena';
        const avail = ok ? 1 : 0.45;
        // The player's saved preferences (Settings) nudge the ranking and explain themselves in the reasons.
        const likesSport = !!pref.sport && c.sport === pref.sport;
        const inWindow = pref.window === 'any' || (pref.window === 'morning' ? hh < 12 : pref.window === 'afternoon' ? hh >= 12 && hh < 17 : hh >= 17);
        const inBudget = pref.maxPrice != null && c.rate <= pref.maxPrice;
        const score = 0.3 * avail + 0.25 * (d == null ? 0.5 : Math.exp(-d / 2.5)) + 0.25 * (familiar ? 0.8 : 0.35) * c.pop + 0.1 * (habit ? 1 : 0) + 0.1 * Math.max(0, Math.min(1, 1 - (c.rate - med) / med)) + 0.12 * (likesSport ? 1 : 0) + 0.08 * (pref.window !== 'any' && inWindow ? 1 : 0) + 0.06 * (inBudget ? 1 : 0);
        const reasons: string[] = [];
        if (likesSport) reasons.push('Your preferred sport');
        if (inBudget) reasons.push('Within your budget');
        if (!ok && alt) reasons.push(`Free at ${alt} instead`);
        if (habit) reasons.push(`Matches your Tue 20:00 futsal history`);
        else if (c.id === 'c-arena-2') reasons.push('You play here often');
        if (d != null && d <= 1.5) reasons.push(`${d.toFixed(1)} km away`);
        if (ok && c.pop < 0.9) reasons.push('Usually quiet at this time');
        if (c.rate <= 0.9 * med) reasons.push('Good value nearby');
        return { courtId: c.id, courtName: c.name, facilityId: f.id, facilityName: f.name, island: f.island, sport: c.sport, surface: c.surface, indoor: c.indoor, lat: f.lat, lng: f.lng, distanceKm: d, available: ok, alternativeStart: alt, priceMvr: priceFor(c, start, dur), score: Math.round(score * 1000) / 1000, reasons: reasons.slice(0, 2) };
      })
      .filter(Boolean)
      .sort((a, b) => b!.score - a!.score);
    return [200, { engine: 'ai', modelVersion: 'hybrid-v1.2 (preview)', requested: { start: iso(start), end: iso(end), durationMin: dur }, results }];
  }
  if (p === '/api/locks') {
    need();
    const k = `${body.courtId}|${Date.parse(body.start)}`;
    if (method === 'POST') S.locks.set(k, { userId: ME.id, until: Date.now() + 120_000 });
    else S.locks.delete(k);
    return [200, { ok: true }];
  }

  // bookings
  if (p === '/api/bookings' && method === 'GET') {
    need();
    return [200, { bookings: S.bookings.filter((b) => b.userId === ME.id).sort((a, b) => b.start - a.start).map(bookingView) }];
  }
  if (p === '/api/bookings' && method === 'POST') {
    const u = need();
    const b = createBooking({ userId: ME.id, actor: { type: 'user', name: u.name }, courtId: body.courtId, start: Date.parse(body.start), durationMinutes: body.durationMinutes === 90 ? 90 : 60, source: 'DIRECT', enforceCap: true });
    track('booked');
    return [201, { booking: bookingView(b) }];
  }
  if ((mm = m(/^\/api\/bookings\/([^/]+)\/cancel$/))) {
    const u = need();
    const b = S.bookings.find((x) => x.id === mm![1]);
    if (!b || b.userId !== ME.id) throw new HttpErr(404, 'NOT_FOUND', 'Booking not found');
    if (b.status !== 'CONFIRMED' || b.start <= Date.now()) throw new HttpErr(409, 'NOT_CANCELLABLE', 'This booking can’t be cancelled');
    b.status = 'CANCELLED';
    audit({ type: 'user', name: u.name }, 'STATUS_CANCELLED', b.courtId, b.id, { ref: b.ref, from: 'CONFIRMED', to: 'CANCELLED' });
    availability(b.courtId, b.start, b.end, 'RELEASED');
    notify(b.userId, 'BOOKING_CANCELLED', `Booking cancelled: ${courtById.get(b.courtId)!.name}, ${fmtWhen(b.start)}`, `Your booking ${b.ref} was cancelled and the slot has been offered to the waitlist.`);
    setTimeout(() => redistribute(b.courtId, b.start, b.end, 'CANCELLED'), 400);
    track('cancelled');
    return [200, { booking: bookingView(b) }];
  }
  if ((mm = m(/^\/api\/bookings\/([^/]+)\/qr$/))) {
    need();
    const b = S.bookings.find((x) => x.id === mm![1] && x.userId === ME.id);
    if (!b || b.status !== 'CONFIRMED') throw new HttpErr(409, 'NOT_CHECKABLE', 'This booking has no active pass');
    const { token, payload } = signQr(b.id);
    if (!q.auto) track('pass-opened'); // the pass that pops up right after booking doesn't count; opening it yourself does
    return [200, { token, expiresAt: iso(payload.exp * 1000), refreshAfterSeconds: 60, checkInOpensAt: iso(b.start - 15 * MIN), checkInClosesAt: iso(b.start + 15 * MIN) }];
  }
  if ((mm = m(/^\/api\/bookings\/([^/]+)\/ics$/))) {
    const b = S.bookings.find((x) => x.id === mm![1]);
    if (!b) throw new HttpErr(404, 'NOT_FOUND', 'Booking not found');
    const c = courtById.get(b.courtId)!;
    const f = facById.get(c.facilityId)!;
    const fmt = (t: number) => iso(t).replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const esc = (v: string) => v.replace(/[\\;,]/g, (x) => `\\${x}`);
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//CourtPulse MV//Demo//EN', 'BEGIN:VEVENT', `UID:${b.id}@courtpulse.mv`, `DTSTAMP:${fmt(Date.now())}`, `DTSTART:${fmt(b.start)}`, `DTEND:${fmt(b.end)}`, `SUMMARY:${esc(`${c.name} · ${f.name}`)}`, `LOCATION:${esc(`${f.name}, ${f.address}`)}`, `DESCRIPTION:${esc(`CourtPulse booking ${b.ref}`)}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    return [200, ics];
  }
  if ((mm = m(/^\/api\/bookings\/([^/]+)\/calendar-links$/))) {
    const b = S.bookings.find((x) => x.id === mm![1]);
    if (!b) throw new HttpErr(404, 'NOT_FOUND', 'Booking not found');
    const c = courtById.get(b.courtId)!;
    const f = facById.get(c.facilityId)!;
    const fmt = (t: number) => iso(t).replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const params = new URLSearchParams({ action: 'TEMPLATE', text: `${c.sport === 'BADMINTON' ? 'Badminton' : c.sport === 'FUTSAL' ? 'Futsal' : 'Turf football'} · ${c.name}`, dates: `${fmt(b.start)}/${fmt(b.end)}`, details: `CourtPulse booking ${b.ref} at ${f.name}.`, location: `${f.name}, ${f.address}`, ctz: 'Indian/Maldives' });
    return [200, { google: `https://calendar.google.com/calendar/render?${params}`, ics: `/api/bookings/${b.id}/ics` }];
  }

  // waitlist
  if (p === '/api/waitlist' && method === 'GET') {
    need();
    const entries = S.entries
      .filter((e) => e.userId === ME.id)
      .map((e) => {
        const c = courtById.get(e.courtId)!;
        const queue = S.entries.filter((x) => x.courtId === e.courtId && x.start === e.start && x.status === 'WAITING').sort((a, b) => b.score - a.score || a.joinedAt - b.joinedAt);
        const ob = e.offeredBookingId ? S.bookings.find((b) => b.id === e.offeredBookingId) : undefined;
        return {
          id: e.id, courtId: c.id, courtName: c.name, facilityName: facById.get(c.facilityId)!.name, sport: c.sport, start: iso(e.start), end: iso(e.end), status: e.status,
          flexMinutes: e.flex, anyCourtInFacility: e.anyCourt, maxPriceMvr: e.maxPrice, priorityScore: e.score, priorityBreakdown: e.breakdown,
          position: e.status === 'WAITING' ? queue.findIndex((x) => x.id === e.id) + 1 : null, queueLength: e.status === 'WAITING' ? queue.length : 0,
          joinedAt: iso(e.joinedAt), offerExpiresAt: e.offerExpiresAt ? iso(e.offerExpiresAt) : null, offeredBookingId: e.offeredBookingId ?? null, offeredStart: ob ? iso(ob.start) : null,
        };
      })
      .sort((a, b) => Number(b.status === 'OFFERED') - Number(a.status === 'OFFERED') || Number(b.status === 'WAITING') - Number(a.status === 'WAITING') || Date.parse(a.start) - Date.parse(b.start));
    return [200, { entries }];
  }
  if (p === '/api/waitlist' && method === 'POST') {
    const u = need();
    const c = typeof body.courtId === 'string' ? courtById.get(body.courtId) : undefined;
    if (!c) throw new HttpErr(404, 'NOT_FOUND', 'Court not found');
    const start = Date.parse(body.start);
    if (!Number.isFinite(start)) throw new HttpErr(400, 'INVALID_SLOT', 'Choose a valid start time');
    const end = start + (body.durationMinutes === 90 ? 90 : 60) * MIN;
    const holder = overlaps(c.id, start, end);
    if (!holder) throw new HttpErr(409, 'SLOT_AVAILABLE', 'This slot is free — book it directly instead');
    if (holder.userId === ME.id) throw new HttpErr(409, 'ALREADY_YOURS', 'You already hold this slot');
    if (S.entries.some((e) => e.userId === ME.id && e.courtId === c.id && e.start === start && ['WAITING', 'OFFERED'].includes(e.status))) throw new HttpErr(409, 'ALREADY_WAITING', "You're already on the waitlist for this slot");
    const now = Date.now();
    const e: Entry = { id: uid(), courtId: c.id, userId: ME.id, start, end, flex: body.flexMinutes ?? 0, anyCourt: !!body.anyCourtInFacility, maxPrice: body.maxPriceMvr ?? null, status: 'WAITING', joinedAt: now, ...priority({ joinedAt: now }, ME, 0.8) };
    S.entries.push(e);
    audit({ type: 'user', name: u.name }, 'WAITLIST_JOINED', c.id, null, { entry_id: e.id, slot_start: iso(start), score: e.score });
    const queue = S.entries.filter((x) => x.courtId === c.id && x.start === start && x.status === 'WAITING').sort((a, b) => b.score - a.score || a.joinedAt - b.joinedAt);
    const position = queue.findIndex((x) => x.id === e.id) + 1;
    // Preview only: if you're first in line, the current holder cancels a few seconds later,
    // so the live offer, countdown and claim flow can be tried.
    if (position === 1 && holder.status === 'CONFIRMED' && holder.userId !== ME.id) {
      setTimeout(() => {
        if (holder.status !== 'CONFIRMED') return;
        holder.status = 'CANCELLED';
        audit({ type: 'user', name: playerOf(holder.userId).name }, 'STATUS_CANCELLED', holder.courtId, holder.id, { ref: holder.ref, from: 'CONFIRMED', to: 'CANCELLED' });
        availability(holder.courtId, holder.start, holder.end, 'RELEASED');
        redistribute(holder.courtId, holder.start, holder.end, 'CANCELLED');
      }, 7000);
    }
    track('waitlist-joined');
    return [201, { entry: { id: e.id, position, queueLength: queue.length } }];
  }
  if ((mm = m(/^\/api\/waitlist\/([^/]+)\/claim$/))) {
    const u = need();
    const e = S.entries.find((x) => x.id === mm![1] && x.userId === ME.id);
    if (!e || e.status !== 'OFFERED') throw new HttpErr(409, 'NO_ACTIVE_OFFER', 'There is no open offer to claim');
    const b = S.bookings.find((x) => x.id === e.offeredBookingId)!;
    if (b.status !== 'HELD' || (b.holdExpiresAt ?? 0) <= Date.now()) {
      expireHold(b.id);
      throw new HttpErr(410, 'OFFER_EXPIRED', 'This offer has expired and moved to the next player');
    }
    b.status = 'CONFIRMED';
    b.holdExpiresAt = null;
    e.status = 'CLAIMED';
    audit({ type: 'user', name: u.name }, 'STATUS_CONFIRMED', b.courtId, b.id, { ref: b.ref, from: 'HELD', to: 'CONFIRMED' });
    availability(b.courtId, b.start, b.end, 'BOOKED');
    notify(b.userId, 'BOOKING_CONFIRMED', `Booking confirmed: ${courtById.get(b.courtId)!.name}, ${fmtWhen(b.start)}`, `You claimed the waitlist slot. Booking ${b.ref} is confirmed for ${fmtWhen(b.start)}. Pay ${b.price} MVR at the desk.`, { sms: true });
    track('offer-claimed');
    return [200, { booking: bookingView(b) }];
  }
  if ((mm = m(/^\/api\/waitlist\/([^/]+)\/decline$/))) {
    const u = need();
    const e = S.entries.find((x) => x.id === mm![1] && x.userId === ME.id);
    if (!e || e.status !== 'OFFERED') throw new HttpErr(409, 'NO_ACTIVE_OFFER', 'There is no open offer to decline');
    const b = S.bookings.find((x) => x.id === e.offeredBookingId)!;
    b.status = 'CANCELLED';
    e.status = 'DECLINED';
    audit({ type: 'user', name: u.name }, 'STATUS_CANCELLED', b.courtId, b.id, { ref: b.ref, from: 'HELD', to: 'CANCELLED' });
    setTimeout(() => redistribute(b.courtId, b.start, b.end, 'DECLINED'), 300);
    return [200, { ok: true }];
  }
  if ((mm = m(/^\/api\/waitlist\/([^/]+)$/)) && method === 'DELETE') {
    need();
    const e = S.entries.find((x) => x.id === mm![1] && x.userId === ME.id && x.status === 'WAITING');
    if (!e) throw new HttpErr(404, 'NOT_FOUND', 'Waiting entry not found');
    e.status = 'CANCELLED';
    return [200, { ok: true }];
  }

  if ((mm = m(/^\/api\/waitlist\/([^/]+)\/timeline$/))) {
    need();
    const e = S.entries.find((x) => x.id === mm![1] && x.userId === ME.id);
    if (!e) throw new HttpErr(404, 'NOT_FOUND', 'Waiting entry not found');
    return [200, { steps: slotTimeline(e.courtId, e.start, ME.id) }];
  }
  // Demo only: skip the 15-minute wait on an offer so the cascade can be seen straight away.
  if (p === '/api/demo/skip-hold' && method === 'POST') {
    need();
    const b = S.bookings.find((x) => x.id === body.bookingId && x.userId === ME.id && x.status === 'HELD');
    if (!b) throw new HttpErr(409, 'NO_ACTIVE_OFFER', 'There is no open offer to skip');
    expireHold(b.id);
    return [200, { ok: true }];
  }

  // admin
  if (p.startsWith('/api/admin/')) {
    const u = needAdmin();
    const scope = scopeOf(u);
    const fid = q.facilityId || body.facilityId;
    if (fid && !inScope(scope, fid)) throw new HttpErr(403, 'FORBIDDEN', 'You do not manage this facility');
    const courts = facilityCourts(scope, fid);

    // ---- facilities and courts: each regional admin manages their own region; a super admin manages every region.
    const text = (v: unknown, min: number, max: number, code: string, msg: string) => {
      const t = String(v ?? '').trim().replace(/\s+/g, ' ');
      if (t.length < min || t.length > max) throw new HttpErr(400, code, msg);
      return t;
    };
    const regionIds = (u.role === 'SUPER_ADMIN' ? Object.keys(REGIONS) : [u.region!]) as RegionId[];
    const checkIsland = (island: string) => {
      const known = Object.values(REGIONS).some((r) => r.islands.some((i) => i.id === island));
      if (!known) throw new HttpErr(400, 'ISLAND_INVALID', 'Choose Malé, Hulhumalé Phase 1 or Hulhumalé Phase 2');
      if (!regionIds.includes(regionOf(island))) throw new HttpErr(403, 'WRONG_REGION', `You manage ${REGIONS[u.region!].label} facilities only`);
    };
    const place = (island: string): [number, number] => {
      const n = FAC.filter((f) => f.island === island).length;
      const [la, ln] = ISLAND_CENTER[island]!;
      return [+(la + (((n * 37) % 100) - 50) / 15000).toFixed(5), +(ln + (((n * 53) % 100) - 50) / 15000).toFixed(5)];
    };
    const slug = (t: string) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'x';
    const diff = (before: Record<string, unknown>, after: Record<string, unknown>) =>
      Object.fromEntries(Object.keys(after).filter((k) => before[k] !== after[k]).map((k) => [k, [before[k], after[k]]]));

    if (p === '/api/admin/catalog' && method === 'GET') {
      const now = Date.now();
      return [200, {
        regions: regionIds.map((r) => ({ id: r, label: REGIONS[r].label, islands: REGIONS[r].islands, adminName: regionAdmin(r) })),
        surfaces: SURFACES,
        facilities: FAC.filter((f) => inScope(scope, f.id)).map((f) => ({
          id: f.id, name: f.name, island: f.island, address: f.address, region: regionOf(f.island), adminName: regionAdmin(regionOf(f.island)),
          courts: COURTS.filter((c) => c.facilityId === f.id).map((c) => ({
            id: c.id, name: c.name, sport: c.sport, surface: c.surface, indoor: c.indoor, baseRateMvr: c.rate, opens: c.opens, closes: c.closes,
            upcoming: S.bookings.filter((b) => b.courtId === c.id && ACTIVE.has(b.status) && b.end > now).length,
          })),
        })),
      }];
    }
    if (p === '/api/admin/facilities' && method === 'POST') {
      const name = text(body.name, 3, 60, 'NAME_INVALID', 'Facility name needs 3 to 60 characters');
      const address = text(body.address, 3, 80, 'ADDRESS_INVALID', 'Enter an address of 3 to 80 characters');
      const island = String(body.island ?? '');
      checkIsland(island);
      if (FAC.some((f) => f.name.toLowerCase() === name.toLowerCase())) throw new HttpErr(409, 'NAME_TAKEN', 'A facility with this name already exists');
      let id = `f-${slug(name)}`;
      for (let i = 2; facById.has(id); i++) id = `f-${slug(name)}-${i}`;
      const [lat, lng] = place(island);
      const f = { id, name, island, address, lat, lng };
      FAC.push(f);
      facById.set(id, f);
      audit({ type: 'admin', name: u.name }, 'FACILITY_CREATED', null, null, { facilityId: id, name, island, address });
      track('catalog-changed');
      return [201, { facility: { id, name, island, address } }];
    }
    if ((mm = m(/^\/api\/admin\/facilities\/([^/]+)$/)) && method === 'PATCH') {
      const f = facById.get(mm[1]!);
      if (!f || !inScope(scope, f.id)) throw new HttpErr(404, 'NOT_FOUND', 'Facility not found');
      const name = text(body.name ?? f.name, 3, 60, 'NAME_INVALID', 'Facility name needs 3 to 60 characters');
      const address = text(body.address ?? f.address, 3, 80, 'ADDRESS_INVALID', 'Enter an address of 3 to 80 characters');
      const island = String(body.island ?? f.island);
      checkIsland(island);
      if (FAC.some((x) => x.id !== f.id && x.name.toLowerCase() === name.toLowerCase())) throw new HttpErr(409, 'NAME_TAKEN', 'A facility with this name already exists');
      const changes = diff({ name: f.name, address: f.address, island: f.island }, { name, address, island });
      if (!Object.keys(changes).length) return [200, { facility: f, unchanged: true }];
      if (island !== f.island) [f.lat, f.lng] = place(island);
      Object.assign(f, { name, address, island });
      audit({ type: 'admin', name: u.name }, 'FACILITY_UPDATED', null, null, { facilityId: f.id, name: f.name, changes });
      track('catalog-changed');
      return [200, { facility: f }];
    }
    const courtFields = (c: { name: string; surface: string; indoor: boolean; rate: number; opens: number; closes: number }, facilityId: string, selfId?: string) => {
      const name = text(body.name ?? c.name, 1, 40, 'NAME_INVALID', 'Court name needs 1 to 40 characters');
      if (COURTS.some((x) => x.id !== selfId && x.facilityId === facilityId && x.name.toLowerCase() === name.toLowerCase())) throw new HttpErr(409, 'NAME_TAKEN', 'This facility already has a court with that name');
      const surface = String(body.surface ?? c.surface);
      if (!SURFACES.includes(surface)) throw new HttpErr(400, 'SURFACE_INVALID', 'Choose a surface from the list');
      const rate = Number(body.baseRateMvr ?? c.rate);
      if (!Number.isInteger(rate) || rate < 50 || rate > 5000) throw new HttpErr(400, 'RATE_INVALID', 'Base rate must be a whole number from MVR 50 to MVR 5,000');
      const opens = Number(body.opens ?? c.opens);
      const closes = Number(body.closes ?? c.closes);
      const okH = (v: number, lo: number, hi: number) => Number.isInteger(v) && v % 60 === 0 && v >= lo && v <= hi;
      if (!okH(opens, 360, 720) || !okH(closes, 720, 1440) || closes - opens < 180) throw new HttpErr(400, 'HOURS_INVALID', 'Opening hours: open between 06:00 and 12:00, close between 12:00 and 24:00, at least 3 hours apart');
      const indoor = body.indoor === undefined ? c.indoor : !!body.indoor;
      return { name, surface, rate, opens, closes, indoor };
    };
    if (p === '/api/admin/courts' && method === 'POST') {
      const f = facById.get(String(body.facilityId ?? ''));
      if (!f || !inScope(scope, f.id)) throw new HttpErr(403, 'FORBIDDEN', 'You do not manage this facility');
      const sport = String(body.sport ?? '');
      if (!['FUTSAL', 'BADMINTON', 'TURF_FOOTBALL'].includes(sport)) throw new HttpErr(400, 'SPORT_INVALID', 'Choose futsal, badminton or turf football');
      const v = courtFields({ name: '', surface: 'indoor-synthetic', indoor: true, rate: 0, opens: 420, closes: 1380 }, f.id);
      if (!body.name) throw new HttpErr(400, 'NAME_INVALID', 'Court name needs 1 to 40 characters');
      let id = `c-${f.id.slice(2)}-${slug(v.name)}`;
      for (let i = 2; courtById.has(id); i++) id = `c-${f.id.slice(2)}-${slug(v.name)}-${i}`;
      const c: Court = { id, facilityId: f.id, sport: sport as Court['sport'], pop: 1, ...v };
      COURTS.push(c);
      courtById.set(id, c);
      audit({ type: 'admin', name: u.name }, 'COURT_CREATED', id, null, { facilityId: f.id, name: v.name, sport, base_rate_mvr: v.rate, hours: `${hm(v.opens)}-${hm(v.closes % 1440)}` });
      track('catalog-changed');
      return [201, { court: { id, name: v.name } }];
    }
    if ((mm = m(/^\/api\/admin\/courts\/([^/]+)$/)) && method === 'PATCH') {
      const c = courtById.get(mm[1]!);
      if (!c || !inScope(scope, c.facilityId)) throw new HttpErr(404, 'NOT_FOUND', 'Court not found');
      if (body.sport && body.sport !== c.sport) throw new HttpErr(400, 'SPORT_LOCKED', 'A court’s sport cannot be changed. Add a new court instead.');
      const v = courtFields(c, c.facilityId, c.id);
      if (v.opens !== c.opens || v.closes !== c.closes) {
        const now = Date.now();
        const out = S.bookings.filter((b) => b.courtId === c.id && ACTIVE.has(b.status) && b.end > now && (localMin(b.start) < v.opens || localMin(b.start) + Math.round((b.end - b.start) / MIN) > v.closes));
        if (out.length) throw new HttpErr(409, 'HOURS_CONFLICT', `${out.length} upcoming booking${out.length > 1 ? 's' : ''} fall outside these hours. Cancel or move them first.`);
      }
      const changes = diff({ name: c.name, surface: c.surface, indoor: c.indoor, rate: c.rate, opens: c.opens, closes: c.closes }, v);
      if (!Object.keys(changes).length) return [200, { court: { id: c.id }, unchanged: true }];
      Object.assign(c, v);
      const shown = Object.fromEntries(Object.entries(changes).map(([k, [a, b]]) => [k === 'rate' ? 'base_rate_mvr' : k, k === 'opens' || k === 'closes' ? [hm(a as number % 1440), hm(b as number % 1440)] : [a, b]]));
      audit({ type: 'admin', name: u.name }, 'COURT_UPDATED', c.id, null, { facilityId: c.facilityId, name: c.name, changes: shown });
      track('catalog-changed');
      return [200, { court: { id: c.id } }];
    }
    if (p === '/api/admin/facilities') return [200, { facilities: FAC.filter((f) => inScope(scope, f.id)).map((f) => ({ id: f.id, name: f.name, island: f.island, courts: COURTS.filter((c) => c.facilityId === f.id).length })) }];
    if (p === '/api/admin/kpis' && fid) {
      // Ticks the tour only when the admin actually picks a different facility.
      if (S.lastKpiFacility && S.lastKpiFacility !== fid) track('facility-switched');
      S.lastKpiFacility = fid;
    }
    if (p === '/api/admin/kpis') {
      const now = Date.now();
      const ids = new Set(courts.map((c) => c.id));
      const cap = courts.reduce((s, c) => s + (c.closes - c.opens) * 7 - (FRI_TO - FRI_FROM), 0);
      let tw = 0, lw = 0, today = 0, ns = 0, att = 0, nsP = 0, attP = 0;
      const td = localDate(now);
      for (const b of S.bookings) {
        if (!ids.has(b.courtId)) continue;
        const used = ['CONFIRMED', 'CHECKED_IN', 'NO_SHOW'].includes(b.status);
        const mins = (b.end - b.start) / MIN;
        if (used && b.start < now && b.start >= now - 7 * DAY) tw += mins;
        else if (used && b.start < now - 7 * DAY && b.start >= now - 14 * DAY) lw += mins;
        if (localDate(b.start) === td && b.status !== 'CANCELLED' && b.status !== 'EXPIRED') today++;
        if (b.start < now && b.start >= now - 30 * DAY) {
          if (b.status === 'NO_SHOW') ns++;
          if (b.status === 'NO_SHOW' || b.status === 'CHECKED_IN') att++;
        } else if (b.start < now - 30 * DAY && b.start >= now - 56 * DAY) {
          if (b.status === 'NO_SHOW') nsP++;
          if (b.status === 'NO_SHOW' || b.status === 'CHECKED_IN') attP++;
        }
      }
      const r1 = (n: number) => Math.round(n * 1000) / 10;
      const blocked = S.audit.filter((a) => a.event === 'CONFLICT_BLOCKED' && a.courtId && ids.has(a.courtId)).length;
      // Backfill: cancelled slots in the last 30 days, how many were offered to the waitlist, and how many were claimed.
      // "Recovered" means the cancelled slot was booked again by someone else (through the waitlist, or directly after the release).
      const cancelledList = S.bookings.filter((b) => ids.has(b.courtId) && b.status === 'CANCELLED' && b.source !== 'WAITLIST' && b.start >= now - 30 * DAY);
      const cancelled = cancelledList.length;
      const offered = S.audit.filter((a) => a.event === 'WAITLIST_OFFERED' && a.courtId && ids.has(a.courtId) && a.at >= now - 30 * DAY).length;
      const rebooked = new Set(S.bookings.filter((b) => ids.has(b.courtId) && b.status !== 'CANCELLED' && b.status !== 'EXPIRED').map((b) => `${b.courtId}|${b.start}`));
      const recovered = cancelledList.filter((b) => rebooked.has(`${b.courtId}|${b.start}`)).length;
      return [200, { occupancyPct: r1(tw / cap), occupancyDeltaPts: r1((tw - lw) / cap), bookingsToday: today, bookingsTodayVsAvg: 3, conflictsBlocked7d: blocked, doubleBookingPairs: 0, doubleBookingRatePct: 0, noShowRatePct: r1(att ? ns / att : 0), noShowDeltaPts: r1((att ? ns / att : 0) - (attP ? nsP / attP : 0)), backfill: { cancelled, offered, recovered, recoveredPct: cancelled ? Math.min(100, Math.round((recovered / cancelled) * 100)) : 0 } }];
    }
    if (p === '/api/admin/bookings.csv') {
      // Booking report for the admin's facilities. Cells that start with = + - @ are prefixed so a spreadsheet won't run them as formulas.
      const now = Date.now();
      const from = q.from && /^\d{4}-\d{2}-\d{2}$/.test(q.from) ? q.from : localDate(now - 30 * DAY);
      const to = q.to && /^\d{4}-\d{2}-\d{2}$/.test(q.to) ? q.to : localDate(now + 14 * DAY);
      if (from > to) throw new HttpErr(400, 'RANGE_INVALID', 'The start date must be on or before the end date');
      const ids = new Set(courts.map((c) => c.id));
      const cell = (v: unknown) => {
        const s = String(v ?? '');
        const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
        return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
      };
      const rows = S.bookings
        .filter((b) => ids.has(b.courtId) && localDate(b.start) >= from && localDate(b.start) <= to)
        .sort((a, b) => a.start - b.start)
        .map((b) => {
          const c = courtById.get(b.courtId)!;
          const f = facById.get(c.facilityId)!;
          return [b.ref, f.name, c.name, c.sport, localDate(b.start), hm(localMin(b.start)), hm(localMin(b.end)), (b.end - b.start) / MIN, b.status, b.source, b.price, b.guestName ?? playerOf(b.userId).name, iso(b.createdAt)];
        });
      audit({ type: 'admin', name: u.name }, 'REPORT_EXPORTED', null, null, { report: 'bookings', facility_id: fid ?? 'all in scope', from, to, rows: rows.length });
      track('report-exported');
      const head = ['reference', 'facility', 'court', 'sport', 'date', 'start', 'end', 'minutes', 'status', 'source', 'price_mvr', 'player', 'created_at'];
      return [200, [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')];
    }
    if (p === '/api/admin/heatmap') return [200, heatmap(courts, +(q.weeks || 8))];
    if (p === '/api/admin/heatmap/cell') {
      track('heatmap-cell'); // the drill-down only opens when the admin clicks a cell
      const weeks = +(q.weeks || 8);
      const dow = +q.dow!;
      const hour = +q.hour!;
      const from = Date.now() - weeks * 7 * DAY;
      const rows = courts.map((c) => {
        let bk = 0, cn = 0, nsh = 0, ci = 0, lead = 0;
        for (const b of S.bookings) {
          if (b.courtId !== c.id || b.start < from || b.start >= Date.now()) continue;
          if (dowOf(localDate(b.start)) !== dow || Math.floor(localMin(b.start) / 60) !== hour) continue;
          if (b.status === 'CANCELLED') cn++;
          else {
            bk++;
            lead += (b.start - b.createdAt) / HOUR;
            if (b.status === 'NO_SHOW') nsh++;
            if (b.status === 'CHECKED_IN') ci++;
          }
        }
        const r1 = (n: number) => Math.round(n * 10) / 10;
        return { courtId: c.id, courtName: c.name, bookings: bk, utilizationPct: Math.min(100, r1((bk / weeks) * 100)), cancellations: cn, noShows: nsh, cancellationRatePct: bk + cn ? r1((cn / (bk + cn)) * 100) : 0, noShowRatePct: nsh + ci ? r1((nsh / (nsh + ci)) * 100) : 0, avgLeadHours: bk ? r1(lead / bk) : 0 };
      });
      const demandN = S.entries.filter((e) => courts.some((c) => c.id === e.courtId) && dowOf(localDate(e.start)) === dow && Math.floor(localMin(e.start) / 60) === hour).length;
      return [200, { dow, hour, weeks, waitlistDemand: demandN, courts: rows }];
    }
    if (p === '/api/admin/forecast/run') track('forecast-run');
    if (p === '/api/admin/forecast' || p === '/api/admin/forecast/run') return [200, forecast(courts, +(q.horizon || body.horizon || 14))];
    if (p === '/api/admin/pricing') {
      const list = S.pricing.filter((r) => courts.some((c) => c.id === r.courtId));
      return [200, { advisory: true, recommendations: list }];
    }
    if (p === '/api/admin/pricing/generate') {
      S.pricing = S.pricing.filter((r) => !courts.some((c) => c.id === r.courtId) || r.status !== 'PENDING');
      const recs = generatePricing(courts);
      S.pricing.unshift(...recs);
      track('pricing-generated');
      audit({ type: 'admin', name: u.name }, 'PRICING_GENERATED', null, null, { facility_id: fid, count: recs.length });
      return [200, { created: recs.length }];
    }
    if ((mm = m(/^\/api\/admin\/pricing\/([^/]+)\/(approve|dismiss)$/))) {
      const r = S.pricing.find((x) => x.id === mm![1]);
      if (!r || !inScope(scope, courtById.get(r.courtId)!.facilityId)) throw new HttpErr(404, 'NOT_FOUND', 'Recommendation not found');
      if (r.status !== 'PENDING') throw new HttpErr(409, 'ALREADY_DECIDED', `This recommendation is already ${r.status.toLowerCase()}`);
      r.status = mm[2] === 'approve' ? 'APPROVED' : 'DISMISSED';
      track('price-decided');
      const ruleId = uid();
      if (r.status === 'APPROVED') S.rules.push({ id: ruleId, courtId: r.courtId, dow: r.dayOfWeek, start: r.startMin, end: r.endMin, rate: r.suggestedRateMvr, approvedAt: Date.now() });
      audit({ type: 'admin', name: u.name }, r.status === 'APPROVED' ? 'PRICE_APPROVED' : 'PRICE_DISMISSED', r.courtId, null, { from: r.currentRateMvr, to: r.suggestedRateMvr, ...(r.status === 'APPROVED' ? { rule_id: ruleId, applies_to: 'new bookings only; existing bookings keep their snapshotted price' } : {}) });
      return [200, { id: r.id, status: r.status }];
    }
    if (p === '/api/admin/checkin/scan') {
      const fail = (status: number, code: string, msg: string, b?: Booking) => {
        audit({ type: 'admin', name: u.name }, 'CHECKIN_REJECTED', b?.courtId ?? null, b?.id ?? null, { reason: code });
        throw new HttpErr(status, code, msg);
      };
      const checkIn = (b: Booking, via: 'qr' | 'reference') => {
        if (!inScope(scope, courtById.get(b.courtId)!.facilityId)) return fail(403, 'WRONG_FACILITY', 'This booking is for a different facility', b);
        if (b.status === 'CHECKED_IN') return fail(409, 'ALREADY_CHECKED_IN', 'Booking is already checked in', b);
        if (b.status !== 'CONFIRMED') return fail(409, 'NOT_CONFIRMED', 'Booking is not confirmed', b);
        if (Date.now() < b.start - 15 * MIN || Date.now() > b.start + 15 * MIN) return fail(422, 'OUTSIDE_WINDOW', 'Outside the check-in window', b);
        b.status = 'CHECKED_IN';
        b.checkedInAt = Date.now();
        audit({ type: 'admin', name: u.name }, 'STATUS_CHECKED_IN', b.courtId, b.id, { ref: b.ref, from: 'CONFIRMED', to: 'CHECKED_IN', via });
        bumpStat(b.userId, 'completed');
        track('checked-in');
        return [200, { result: 'CHECKED_IN', booking: bookingView(b) }] as [number, J];
      };
      // Fallback when the camera is off or denied: type the booking reference instead.
      if (body.ref) {
        const r = String(body.ref).trim().toUpperCase();
        const bk = S.bookings.find((x) => x.ref.toUpperCase() === r);
        if (!bk) return fail(404, 'NOT_FOUND', 'No booking has that reference');
        return checkIn(bk, 'reference');
      }
      const parts = String(body.token ?? '').trim().split('.');
      if (parts.length !== 3 || parts[0] !== 'cp1') return fail(400, 'MALFORMED', 'Not a CourtPulse pass');
      if (sha256(QR_SECRET + parts[1]).slice(0, 43) !== parts[2]) return fail(400, 'BAD_SIGNATURE', 'Pass signature is invalid');
      let pl: J;
      try {
        pl = JSON.parse(unb64(parts[1]!));
      } catch {
        return fail(400, 'MALFORMED', 'Not a CourtPulse pass');
      }
      if (!(pl.exp * 1000 >= Date.now() - 30_000)) return fail(410, 'EXPIRED', 'Pass code expired — ask the player to reopen their pass');
      const b = S.bookings.find((x) => x.id === pl.bid);
      if (!b) return fail(404, 'NOT_FOUND', 'No booking matches this pass');
      if (!inScope(scope, courtById.get(b.courtId)!.facilityId)) return fail(403, 'WRONG_FACILITY', 'This booking is for a different facility', b);
      if (S.scans.has(pl.jti)) return fail(409, 'REPLAYED', 'This pass code was already scanned', b);
      S.scans.add(pl.jti);
      return checkIn(b, 'qr');
    }
    if (p === '/api/admin/audit') {
      const ids = new Set(courts.map((c) => c.id));
      const list = [...S.audit]
        .reverse()
        .filter((a) => !scope || (a.courtId ? ids.has(a.courtId) : !a.payload.facilityId || inScope(scope, String(a.payload.facilityId))))
        .slice(0, +(q.limit || 50))
        .map((a) => ({ id: a.id, at: iso(a.at), event: a.event, actorType: a.actorType, actorName: a.actorName, bookingRef: a.bookingId ? S.bookings.find((b) => b.id === a.bookingId)?.ref ?? null : null, courtName: a.courtId ? courtById.get(a.courtId)?.name ?? null : null, payload: a.payload, hash: a.hash, prevHash: a.prev }));
      return [200, { entries: list }];
    }
    if (p === '/api/admin/audit/verify') {
      if (q.manual) track('audit-verified');
      return [200, verifyAudit()];
    }
    // Front desk: free slots for a walk-in, including one that is already under way.
    if (p === '/api/admin/walk-in/slots') {
      const c = courtById.get(q.courtId ?? '');
      if (!c || !inScope(scope, c.facilityId)) throw new HttpErr(404, 'NOT_FOUND', 'Court not found');
      const dur = q.duration === '90' ? 90 : 60;
      const date = q.date || localDate(Date.now());
      const now = Date.now();
      const slots = templates(c, date, dur)
        .filter((t) => t.end > now && !overlaps(c.id, t.start, t.end))
        .map((t) => ({ start: iso(t.start), end: iso(t.end), label: hm(t.min), priceMvr: priceFor(c, t.start, dur), inProgress: t.start <= now }));
      return [200, { court: { id: c.id, name: c.name, facilityName: facById.get(c.facilityId)!.name }, date, duration: dur, slots }];
    }
    if (p === '/api/admin/walk-in' && method === 'POST') {
      const c = courtById.get(body.courtId);
      if (!c || !inScope(scope, c.facilityId)) throw new HttpErr(403, 'FORBIDDEN', 'You do not manage this facility');
      const guest = String(body.guestName ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
      if (guest.length < 2) throw new HttpErr(400, 'NAME_REQUIRED', 'Enter the player’s name');
      const start = Date.parse(body.start);
      // Phone bookings are for a later slot: they need a Maldivian number and are confirmed, not checked in.
      const phone = body.channel === 'PHONE';
      const digits = String(body.guestPhone ?? '').replace(/[\s-]/g, '').replace(/^\+?960/, '');
      if (phone && !/^[379]\d{6}$/.test(digits)) throw new HttpErr(400, 'PHONE_INVALID', 'Enter a 7-digit Maldivian number, for example 777 1234');
      const b = createBooking({
        userId: phone ? `phone:${digits}` : `walkin:${guest.toLowerCase()}`, actor: { type: 'admin', name: u.name }, courtId: c.id, start, durationMinutes: body.durationMinutes === 90 ? 90 : 60,
        source: phone ? 'PHONE' : 'WALK_IN', allowStarted: !phone, guestName: guest, guestPhone: phone ? digits : undefined,
        status: !phone && start <= Date.now() + 15 * MIN ? 'CHECKED_IN' : 'CONFIRMED',
      });
      track('walk-in');
      return [201, { booking: { ...bookingView(b), guestName: guest, collectMvr: b.price, channel: phone ? 'PHONE' : 'WALK_IN' } }];
    }
    if (p === '/api/admin/demo/simulate-friday' && method === 'POST') {
      const f = facById.get(fid || S.lastKpiFacility || '') ?? FAC.find((x) => inScope(scope, x.id))!;
      return [200, simulateBusyFriday(facilityCourts(scope, f.id), f.name, u.name)];
    }
    // Demo only: a fresh pass for a player who is arriving now, so the scanner can be tried without a second device.
    if (p === '/api/admin/demo/sample-pass') {
      const now = Date.now();
      const ok = (b: Booking) => b.status === 'CONFIRMED' && b.userId !== ME.id && Math.abs(now - b.start) < 10 * MIN && inScope(scope, courtById.get(b.courtId)!.facilityId);
      let b = S.bookings.find(ok);
      if (!b) {
        const start = Math.floor(now / (5 * MIN)) * 5 * MIN - 5 * MIN;
        const court = courts.find((c) => inScope(scope, c.facilityId) && !overlaps(c.id, start, start + HOUR));
        if (!court) throw new HttpErr(409, 'NO_FREE_COURT', 'Every court is busy right now. Try again in a few minutes.');
        const pl = PLAYERS[Math.floor(Math.random() * PLAYERS.length)]!;
        b = pushB({ id: uid(), ref: ref(), courtId: court.id, userId: pl.id, start, end: start + HOUR, status: 'CONFIRMED', source: 'DIRECT', price: court.rate, holdExpiresAt: null, checkedInAt: null, createdAt: now - DAY });
        index(b);
      }
      const iat = Math.floor(now / 1000);
      const body = b64(JSON.stringify({ v: 1, bid: b.id, uid: b.userId, jti: uid(), iat, exp: iat + 120 }));
      const c = courtById.get(b.courtId)!;
      return [200, { token: `cp1.${body}.${sha256(QR_SECRET + body).slice(0, 43)}`, player: playerOf(b.userId).name, court: `${facById.get(c.facilityId)!.name} · ${c.name}`, start: iso(b.start) }];
    }
  }
  throw new HttpErr(404, 'NOT_FOUND', `${method} ${p} is not available in this preview`);
}
