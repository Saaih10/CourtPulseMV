import type { FastifyInstance } from 'fastify';
import { auditTx } from '../audit.js';
import { need } from '../auth.js';
import { UNIQUE_VIOLATION, q, q1, tx } from '../db.js';
import { availability } from '../events.js';
import { HttpErr, fmtWhen } from '../format.js';
import { idempotent } from '../idempotency.js';
import { notify } from '../notify.js';
import { cancelHold, jobs, scheduleRedistribute } from '../queue.js';
import { J, MIN, iso } from '../time.js';
import { ACTIVE, bookingView, getBooking } from '../domain/bookings.js';
import { priority, expireHold } from '../domain/waitlist.js';
import { track } from '../domain/track.js';

const demoHolder = process.env.DEMO_SIMULATE_HOLDER !== '0';

export async function waitlistRoutes(app: FastifyInstance) {
  app.get('/api/waitlist', async (req) => {
    const u = need(req);
    const rows = await q<J>(
      `SELECT e.*, c.name AS court_name, c.sport, f.name AS facility_name, ob.start_at AS offered_start
         FROM waitlist_entries e JOIN courts c ON c.id = e.court_id JOIN facilities f ON f.id = c.facility_id
         LEFT JOIN bookings ob ON ob.id = e.offered_booking_id
        WHERE e.user_id = $1 ORDER BY e.joined_at DESC LIMIT 100`,
      [u.id],
    );
    const entries = [];
    for (const e of rows) {
      let position: number | null = null;
      let queueLength = 0;
      if (e.status === 'WAITING') {
        const queue = await q<{ id: string }>("SELECT id FROM waitlist_entries WHERE court_id = $1 AND start_at = $2 AND status = 'WAITING' ORDER BY score DESC, joined_at ASC", [e.court_id, e.start_at]);
        position = queue.findIndex((x) => x.id === e.id) + 1;
        queueLength = queue.length;
      }
      entries.push({
        id: e.id, courtId: e.court_id, courtName: e.court_name, facilityName: e.facility_name, sport: e.sport, start: iso(e.start_at), end: iso(e.end_at), status: e.status,
        flexMinutes: e.flex_minutes, anyCourtInFacility: e.any_court, maxPriceMvr: e.max_price, priorityScore: Number(e.score), priorityBreakdown: e.breakdown, position, queueLength,
        joinedAt: iso(e.joined_at), offerExpiresAt: e.offer_expires_at ? iso(e.offer_expires_at) : null, offeredBookingId: e.offered_booking_id ?? null, offeredStart: e.offered_start ? iso(e.offered_start) : null,
      });
    }
    const rank = (s: string) => (s === 'OFFERED' ? 0 : s === 'WAITING' ? 1 : 2);
    entries.sort((a, b) => rank(a.status) - rank(b.status) || Date.parse(a.start) - Date.parse(b.start));
    return { entries };
  });

  app.post('/api/waitlist', async (req, reply) => {
    const u = need(req);
    const b = (req.body ?? {}) as J;
    const court = typeof b.courtId === 'string' ? await q1<J>('SELECT c.*, f.name AS facility_name FROM courts c JOIN facilities f ON f.id = c.facility_id WHERE c.id = $1', [b.courtId]) : undefined;
    if (!court) throw new HttpErr(404, 'NOT_FOUND', 'Court not found');
    const start = Date.parse(b.start);
    if (!Number.isFinite(start)) throw new HttpErr(400, 'INVALID_SLOT', 'Choose a valid start time');
    const end = start + (b.durationMinutes === 90 ? 90 : 60) * MIN;
    const holder = await q1<J>('SELECT b.*, u.can_login, u.name AS holder_name FROM bookings b JOIN users u ON u.id = b.user_id WHERE b.court_id = $1 AND b.status = ANY($2) AND b.start_at < $4 AND b.end_at > $3 LIMIT 1', [court.id, ACTIVE, new Date(start).toISOString(), new Date(end).toISOString()]);
    if (!holder) throw new HttpErr(409, 'SLOT_AVAILABLE', 'This slot is free — book it directly instead');
    if (holder.user_id === u.id) throw new HttpErr(409, 'ALREADY_YOURS', 'You already hold this slot');
    const plays = (await q1<{ n: number }>("SELECT count(*)::int AS n FROM bookings bk JOIN courts bc ON bc.id = bk.court_id WHERE bk.user_id = $1 AND bc.facility_id = $2 AND bk.status IN ('CHECKED_IN','CONFIRMED','NO_SHOW')", [u.id, court.facility_id]))!.n;
    const pr = priority(Date.now(), { completed: u.completed, noShows: u.no_shows }, plays / 6);
    const id = `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    try {
      await tx(async (cl) => {
        await q(
          `INSERT INTO waitlist_entries (id, court_id, user_id, start_at, end_at, flex_minutes, any_court, max_price, score, breakdown) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [id, court.id, u.id, new Date(start).toISOString(), new Date(end).toISOString(), Number(b.flexMinutes ?? 0) || 0, !!b.anyCourtInFacility, b.maxPriceMvr ?? null, pr.score, JSON.stringify(pr.breakdown)],
          cl,
        );
        await auditTx(cl, { type: 'user', name: u.name }, 'WAITLIST_JOINED', court.id, null, { entry_id: id, slot_start: iso(start), score: pr.score });
      });
    } catch (err: any) {
      if (err.code === UNIQUE_VIOLATION) throw new HttpErr(409, 'ALREADY_WAITING', "You're already on the waitlist for this slot");
      throw err;
    }
    const queue = await q<{ id: string }>("SELECT id FROM waitlist_entries WHERE court_id = $1 AND start_at = $2 AND status = 'WAITING' ORDER BY score DESC, joined_at ASC", [court.id, new Date(start).toISOString()]);
    const position = queue.findIndex((x) => x.id === id) + 1;
    // Demo preview: a sample player holding the slot cancels a few seconds after you join first in line, so the live offer can be seen.
    if (demoHolder && position === 1 && holder.status === 'CONFIRMED' && !holder.can_login) await jobs.add('demo-holder-cancels', { bookingId: holder.id }, { delay: 7000, removeOnComplete: true, removeOnFail: 50 });
    void track(u.id, 'waitlist-joined');
    return reply.code(201).send({ entry: { id, position, queueLength: queue.length } });
  });

  app.post('/api/waitlist/:id/claim', async (req, reply) => {
    const u = need(req);
    const { id } = req.params as J;
    return idempotent(req, reply, u.id, async () => {
      const e = await q1<J>("SELECT * FROM waitlist_entries WHERE id = $1 AND user_id = $2 AND status = 'OFFERED'", [id, u.id]);
      if (!e) throw new HttpErr(409, 'NO_ACTIVE_OFFER', 'There is no open offer to claim');
      // One atomic statement: the hold is claimed only if it is still ours and has not run out.
      const claimed = await tx(async (cl) => {
        const r = await q<J>("UPDATE bookings SET status = 'CONFIRMED', hold_expires_at = NULL WHERE id = $1 AND user_id = $2 AND status = 'HELD' AND hold_expires_at > now() RETURNING *", [e.offered_booking_id, u.id], cl);
        if (!r.length) return null;
        await q("UPDATE waitlist_entries SET status = 'CLAIMED' WHERE id = $1", [id], cl);
        await auditTx(cl, { type: 'user', name: u.name }, 'STATUS_CONFIRMED', r[0]!.court_id, r[0]!.id, { ref: r[0]!.ref, from: 'HELD', to: 'CONFIRMED' });
        return r[0]!;
      });
      if (!claimed) {
        await expireHold(e.offered_booking_id);
        throw new HttpErr(410, 'OFFER_EXPIRED', 'This offer has expired and moved to the next player');
      }
      await cancelHold(claimed.id);
      void track(u.id, 'offer-claimed');
      void availability(claimed.court_id, claimed.start_at, claimed.end_at, 'BOOKED');
      const b = (await getBooking(claimed.id))!;
      await notify(u.id, 'BOOKING_CONFIRMED', `Booking confirmed: ${b.court_name}, ${fmtWhen(b.start_at)}`, `You claimed the waitlist slot. Booking ${b.ref} is confirmed for ${fmtWhen(b.start_at)}. Pay ${b.price} MVR at the desk.`, { sms: true });
      return { status: 200, data: { booking: bookingView(b) } };
    });
  });

  app.post('/api/waitlist/:id/decline', async (req) => {
    const u = need(req);
    const e = await q1<J>("SELECT * FROM waitlist_entries WHERE id = $1 AND user_id = $2 AND status = 'OFFERED'", [(req.params as J).id, u.id]);
    if (!e) throw new HttpErr(409, 'NO_ACTIVE_OFFER', 'There is no open offer to decline');
    const b = await tx(async (cl) => {
      const r = await q<J>("UPDATE bookings SET status = 'CANCELLED' WHERE id = $1 AND status = 'HELD' RETURNING *", [e.offered_booking_id], cl);
      await q("UPDATE waitlist_entries SET status = 'DECLINED' WHERE id = $1", [e.id], cl);
      if (r[0]) await auditTx(cl, { type: 'user', name: u.name }, 'STATUS_CANCELLED', r[0].court_id, r[0].id, { ref: r[0].ref, from: 'HELD', to: 'CANCELLED' });
      return r[0];
    });
    if (b) {
      await cancelHold(b.id);
      await scheduleRedistribute(b.court_id, b.start_at, b.end_at, 'DECLINED');
    }
    return { ok: true };
  });

  app.delete('/api/waitlist/:id', async (req) => {
    const u = need(req);
    const r = await q("UPDATE waitlist_entries SET status = 'CANCELLED' WHERE id = $1 AND user_id = $2 AND status = 'WAITING' RETURNING id", [(req.params as J).id, u.id]);
    if (!r.length) throw new HttpErr(404, 'NOT_FOUND', 'Waiting entry not found');
    return { ok: true };
  });

  // "How the queue moved" for one slot, rebuilt from the audit log. Other players are never named.
  app.get('/api/waitlist/:id/timeline', async (req) => {
    const u = need(req);
    const e = await q1<J>('SELECT * FROM waitlist_entries WHERE id = $1 AND user_id = $2', [(req.params as J).id, u.id]);
    if (!e) throw new HttpErr(404, 'NOT_FOUND', 'Waiting entry not found');
    const rows = await q<J>(
      `SELECT a.at, a.event, a.payload, b.source AS bsource, b.user_id AS buser, we.user_id AS entry_user
         FROM audit_log a LEFT JOIN bookings b ON b.id = a.booking_id LEFT JOIN waitlist_entries we ON we.id = a.payload->>'entry_id'
        WHERE a.court_id = $1 AND a.event IN ('WAITLIST_JOINED','STATUS_CANCELLED','WAITLIST_OFFERED','STATUS_EXPIRED','STATUS_CONFIRMED')
          AND (a.payload->>'slot_start' = $2 OR b.start_at = $3) ORDER BY a.id`,
      [e.court_id, iso(e.start_at), new Date(e.start_at).toISOString()],
    );
    const steps = rows.flatMap((a): J[] => {
      const at = iso(a.at);
      const mineEntry = a.entry_user === u.id;
      switch (a.event) {
        case 'WAITLIST_JOINED': return [{ at, kind: 'joined', mine: mineEntry, title: mineEntry ? 'You joined the queue' : 'Another player joined the queue' }];
        case 'STATUS_CANCELLED': {
          const fromOffer = a.bsource === 'WAITLIST';
          const mine = fromOffer && a.buser === u.id;
          return [fromOffer ? { at, kind: 'declined', mine, title: mine ? 'You declined the offer' : 'The offered player declined', detail: 'The slot moves to the next player in line.' } : { at, kind: 'released', mine: false, title: 'The current holder cancelled', detail: 'The slot is released and the waitlist is checked.' }];
        }
        case 'WAITLIST_OFFERED': return [{ at, kind: 'offered', mine: mineEntry, title: mineEntry ? 'The slot was offered to you' : 'The slot was offered to the top-ranked player', detail: `${a.payload.candidates} in line · priority ${Number(a.payload.score).toFixed(1)} · ${a.payload.hold_minutes}-minute hold` }];
        case 'STATUS_EXPIRED': { const mine = a.buser === u.id; return [{ at, kind: 'expired', mine, title: mine ? 'Your hold expired' : 'The hold expired with no answer', detail: 'The next player in line is offered the slot.' }]; }
        case 'STATUS_CONFIRMED': { const mine = a.buser === u.id; return [{ at, kind: 'claimed', mine, title: mine ? 'You claimed the slot' : 'The offer was accepted' }]; }
        default: return [];
      }
    });
    return { steps };
  });

  // Demo only: skip the 15-minute wait on an offer so the cascade can be seen straight away.
  app.post('/api/demo/skip-hold', async (req) => {
    const u = need(req);
    const b = await q1<J>("SELECT id FROM bookings WHERE id = $1 AND user_id = $2 AND status = 'HELD'", [((req.body ?? {}) as J).bookingId, u.id]);
    if (!b) throw new HttpErr(409, 'NO_ACTIVE_OFFER', 'There is no open offer to skip');
    await expireHold(b.id);
    return { ok: true };
  });
}
