import type { PoolClient } from 'pg';
import { audit, auditTx } from '../audit.js';
import { Db, EXCLUSION_VIOLATION, UNIQUE_VIOLATION, pool, q, q1, tx } from '../db.js';
import { HttpErr, fmtWhen } from '../format.js';
import { availability, emitUser, redis } from '../events.js';
import { notify } from '../notify.js';
import { scheduleRedistribute } from '../queue.js';
import { newRef } from '../seed.js';
import { DAY, HORIZON_DAYS, J, MAX_UPCOMING, MIN, hm, iso, localDate } from '../time.js';
import { getCourt, loadRules, priceFor, rulesUsed, templates } from './pricing.js';

export interface BookingRow {
  id: string; ref: string; court_id: string; user_id: string; start_at: Date; end_at: Date; status: string; source: string; price: number;
  hold_expires_at: Date | null; checked_in_at: Date | null; created_at: Date; entry_id: string | null; guest_name: string | null;
  court_name?: string; sport?: string; facility_id?: string; facility_name?: string;
}

export const BOOKING_SELECT = `SELECT b.*, c.name AS court_name, c.sport, c.facility_id, f.name AS facility_name
  FROM bookings b JOIN courts c ON c.id = b.court_id JOIN facilities f ON f.id = c.facility_id`;

export const getBooking = (id: string, db: Db = pool) => q1<BookingRow>(`${BOOKING_SELECT} WHERE b.id = $1`, [id], db);

export function bookingView(b: BookingRow): J {
  return {
    id: b.id, ref: b.ref, courtId: b.court_id, courtName: b.court_name, facilityId: b.facility_id, facilityName: b.facility_name, sport: b.sport,
    start: iso(b.start_at), end: iso(b.end_at), status: b.status, source: b.source, priceMvr: b.price,
    holdExpiresAt: b.hold_expires_at ? iso(b.hold_expires_at) : null, checkedInAt: b.checked_in_at ? iso(b.checked_in_at) : null, createdAt: iso(b.created_at),
  };
}

export const ACTIVE = ['HELD', 'CONFIRMED', 'CHECKED_IN'];

export interface NewBooking {
  userId: string;
  actor: { type: string; name: string };
  courtId: string;
  start: number;
  durationMinutes: 60 | 90;
  source: 'DIRECT' | 'WALK_IN' | 'PHONE';
  /** Walk-ins may start a few minutes ago: the player is already at the desk. */
  allowStarted?: boolean;
  guestName?: string;
  /** Phone bookings: digits only; only the last four are written to the audit log. */
  guestPhone?: string;
  status?: 'CONFIRMED' | 'CHECKED_IN';
  /** Online players are limited to six upcoming bookings. */
  enforceCap?: boolean;
}

/**
 * The one way a booking is created: online, walk-in, phone and the busy-Friday simulator all come through here.
 *
 * The overlap rule is enforced by the database. We try to insert and let the GiST exclusion constraint decide: if another
 * transaction already holds an overlapping slot, Postgres refuses the row, whatever the timing, and we answer 409.
 */
export async function createBooking(o: NewBooking): Promise<BookingRow> {
  if (!Number.isFinite(o.start)) throw new HttpErr(400, 'INVALID_SLOT', 'Choose a valid start time');
  const c = await getCourt(o.courtId);
  if (!c) throw new HttpErr(404, 'NOT_FOUND', 'Court not found');
  const dur = o.durationMinutes;
  const end = o.start + dur * MIN;
  const now = Date.now();
  if (o.allowStarted ? end <= now : o.start <= now) throw new HttpErr(400, 'SLOT_IN_PAST', o.allowStarted ? 'That slot has already finished' : 'That slot has already started');
  if (localDate(o.start) > localDate(now + HORIZON_DAYS * DAY)) throw new HttpErr(400, 'BEYOND_HORIZON', `Bookings open ${HORIZON_DAYS} days ahead`);
  if (!templates(c, localDate(o.start), dur).some((t) => t.start === o.start)) throw new HttpErr(400, 'INVALID_SLOT', 'That start time is not a bookable slot');
  // Fast-fail gate: the first request for a slot goes on to the database; others arriving while it is in flight are refused at once, without
  // queueing for locks. This is only an optimisation. The exclusion constraint below is what actually guarantees no double booking, and the gate
  // is released the moment the first request finishes, so a cancelled slot can be booked again straight away.
  const gate = `claim:${c.id}:${o.start}`;
  let claimed = true;
  try { claimed = (await redis.set(gate, '1', 'PX', 8000, 'NX')) === 'OK'; } catch { /* Redis unavailable: skip the gate and let the database decide */ }
  if (!claimed) {
    void audit(o.actor, 'CONFLICT_BLOCKED', c.id, null, { slot_start: iso(o.start), source: o.source }).catch((e) => console.error('audit write failed', e));
    throw new HttpErr(409, 'SLOT_CONFLICT', 'Someone else just booked this slot. Pick another time or join the waitlist.');
  }
  let rules: Awaited<ReturnType<typeof loadRules>>;
  let price: ReturnType<typeof priceFor>;
  try {
    rules = await loadRules(c.id);
    price = priceFor(c, o.start, dur, rules);
  } catch (err) {
    if (claimed) void redis.del(gate).catch(() => {}); // do not leave the slot looking busy if we never reached the database
    throw err;
  }
  const status = o.status ?? 'CONFIRMED';

  type Outcome = { conflict: true } | { conflict: false; booking: BookingRow };
  const out = await tx<Outcome | 'cap'>(async (cl) => {
    if (o.enforceCap) {
      // Two simultaneous requests from one player must not both slip under the cap: take turns per player.
      await cl.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cap:${o.userId}`]);
      const n = (await q<{ n: number }>("SELECT count(*)::int AS n FROM bookings WHERE user_id = $1 AND status IN ('HELD','CONFIRMED') AND end_at > now()", [o.userId], cl))[0]!.n;
      if (n >= MAX_UPCOMING) return 'cap';
    }
    // Take turns per court. The exclusion constraint alone is correct, but when dozens of requests insert overlapping rows at the same
    // instant PostgreSQL can detect a deadlock between two of them and abort one with a 500. A short lock per court (released at commit)
    // lets them queue instead; the constraint still decides who wins, so this is only about avoiding that deadlock.
    await cl.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`court:${c.id}`]);
    for (let attempt = 0; ; attempt++) {
      await cl.query('SAVEPOINT try_insert');
      try {
        const id = `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
        const row = (
          await q<BookingRow>(
            `INSERT INTO bookings (id, ref, court_id, user_id, start_at, end_at, status, source, price, checked_in_at, guest_name)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
            [id, newRef(), c.id, o.userId, new Date(o.start).toISOString(), new Date(end).toISOString(), status, o.source, price, status === 'CHECKED_IN' ? new Date().toISOString() : null, o.guestName ?? null],
            cl,
          )
        )[0]!;
        await auditTx(cl, o.actor, o.source === 'WALK_IN' ? 'BOOKING_WALK_IN' : o.source === 'PHONE' ? 'BOOKING_PHONE' : 'BOOKING_CONFIRMED', c.id, row.id, {
          ref: row.ref, status, source: o.source, price_mvr: price, rate_snapshot_mvr: price, rate_rules: rulesUsed(c, o.start, dur, rules), base_rate_mvr: c.rate,
          ...(o.guestName ? { guest: o.guestName } : {}), ...(o.guestPhone ? { guest_phone: `••• ${o.guestPhone.slice(-4)}` } : {}),
        });
        return { conflict: false, booking: row };
      } catch (err: any) {
        await cl.query('ROLLBACK TO SAVEPOINT try_insert');
        if (err.code === EXCLUSION_VIOLATION) {
          // Someone else holds an overlapping slot. Leave the transaction at once (so the court's lock is free for the next request);
          // the refusal is written to the audit log right after, below.
          return { conflict: true };
        }
        if (err.code === UNIQUE_VIOLATION && attempt < 5) continue; // booking reference collided: try another
        throw err;
      }
    }
  }).finally(() => { if (claimed) void redis.del(gate).catch(() => {}); });

  if (out === 'cap') throw new HttpErr(409, 'BOOKING_LIMIT', `You can hold at most ${MAX_UPCOMING} upcoming bookings`);
  if (out.conflict) {
    // A refusal changes nothing, so the player need not wait for its audit entry (a hash-chained write that takes turns with every
    // other entry for this court). It is still recorded, a moment later; under a 50-player race this keeps answers fast.
    void audit(o.actor, 'CONFLICT_BLOCKED', c.id, null, { slot_start: iso(o.start), source: o.source }).catch((e) => console.error('audit write failed', e));
  }
  if (out.conflict) throw new HttpErr(409, 'SLOT_CONFLICT', 'Someone else just booked this slot. Pick another time or join the waitlist.');
  const b = (await getBooking(out.booking.id))!;
  void availability(c.id, o.start, end, 'BOOKED');
  if (o.source === 'DIRECT') {
    const when = fmtWhen(o.start);
    await notify(o.userId, 'BOOKING_CONFIRMED', `Booking confirmed: ${c.name}, ${when}`, `Your booking ${b.ref} is confirmed for ${when} (${dur} min). Pay ${b.price} MVR at the desk. Show your QR pass at check-in.`, { sms: true });
    await notify(o.userId, 'BOOKING_REMINDER', `Reminder: ${c.name} in 1 hour`, `Your booking ${b.ref} starts at ${when}. Check-in opens 15 minutes before.`, { sendAt: o.start - 60 * MIN });
  }
  void emitUser(o.userId, 'BOOKING_UPDATED', { bookingId: b.id });
  return b;
}

export async function cancelBooking(b: BookingRow, actorName: string) {
  const changed = await tx(async (cl) => {
    const r = await q<{ id: string }>("UPDATE bookings SET status = 'CANCELLED' WHERE id = $1 AND status = 'CONFIRMED' AND start_at > now() RETURNING id", [b.id], cl);
    if (!r.length) return false;
    await auditTx(cl, { type: 'user', name: actorName }, 'STATUS_CANCELLED', b.court_id, b.id, { ref: b.ref, from: 'CONFIRMED', to: 'CANCELLED' });
    return true;
  });
  if (!changed) throw new HttpErr(409, 'NOT_CANCELLABLE', 'This booking can’t be cancelled');
  void availability(b.court_id, b.start_at, b.end_at, 'RELEASED');
  await scheduleRedistribute(b.court_id, b.start_at, b.end_at, 'CANCELLED');
  await notify(b.user_id, 'BOOKING_CANCELLED', `Booking cancelled: ${b.court_name}, ${fmtWhen(b.start_at)}`, `Your booking ${b.ref} was cancelled and the slot has been offered to the waitlist.`);
  return changed;
}

export { hm };
