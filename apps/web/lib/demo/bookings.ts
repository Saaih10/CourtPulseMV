/* eslint-disable @typescript-eslint/no-explicit-any */
// One place that creates a booking, so online bookings, front-desk walk-ins and the scenario
// simulator all go through the same overlap check, audit entry and live event.
import { courtById } from './catalog';
import { HttpErr, audit, fmtWhen, index, notify, overlaps, pushB, ref, S, uid } from './state';
import { availability } from './events';
import { priceFor, rulesUsed, templates } from './views';
import { DAY, MIN, iso, localDate } from './core';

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

export const MAX_UPCOMING = 6;
/** Players can book up to 14 local days ahead (today counts as day 0). */
export const HORIZON_DAYS = 14;

export function createBooking(o: NewBooking) {
  const c = courtById.get(o.courtId);
  if (!c) throw new HttpErr(404, 'NOT_FOUND', 'Court not found');
  if (!Number.isFinite(o.start)) throw new HttpErr(400, 'INVALID_SLOT', 'Choose a valid start time');
  const dur = o.durationMinutes;
  const end = o.start + dur * MIN;
  const now = Date.now();
  if (o.allowStarted ? end <= now : o.start <= now) throw new HttpErr(400, 'SLOT_IN_PAST', o.allowStarted ? 'That slot has already finished' : 'That slot has already started');
  if (localDate(o.start) > localDate(now + HORIZON_DAYS * DAY)) throw new HttpErr(400, 'BEYOND_HORIZON', `Bookings open ${HORIZON_DAYS} days ahead`);
  if (!templates(c, localDate(o.start), dur).some((t) => t.start === o.start)) throw new HttpErr(400, 'INVALID_SLOT', 'That start time is not a bookable slot');
  if (o.enforceCap && S.bookings.filter((b) => b.userId === o.userId && (b.status === 'HELD' || b.status === 'CONFIRMED') && b.end > now).length >= MAX_UPCOMING)
    throw new HttpErr(409, 'BOOKING_LIMIT', `You can hold at most ${MAX_UPCOMING} upcoming bookings`);
  if (overlaps(c.id, o.start, end)) {
    audit(o.actor, 'CONFLICT_BLOCKED', c.id, null, { slot_start: iso(o.start), source: o.source });
    throw new HttpErr(409, 'SLOT_CONFLICT', 'Someone else just booked this slot. Pick another time or join the waitlist.');
  }
  const status = o.status ?? 'CONFIRMED';
  const b = pushB({
    id: uid(), ref: ref(), courtId: c.id, userId: o.userId, start: o.start, end, status, source: o.source, price: priceFor(c, o.start, dur),
    holdExpiresAt: null, checkedInAt: status === 'CHECKED_IN' ? now : null, createdAt: now, guestName: o.guestName,
  });
  index(b);
  S.locks.delete(`${c.id}|${o.start}`);
  audit(o.actor, o.source === 'WALK_IN' ? 'BOOKING_WALK_IN' : o.source === 'PHONE' ? 'BOOKING_PHONE' : 'BOOKING_CONFIRMED', c.id, b.id, {
    ref: b.ref, status, source: o.source, price_mvr: b.price, rate_snapshot_mvr: b.price, rate_rules: rulesUsed(c, o.start, dur), base_rate_mvr: c.rate, ...(o.guestName ? { guest: o.guestName } : {}), ...(o.guestPhone ? { guest_phone: `••• ${o.guestPhone.slice(-4)}` } : {}),
  });
  availability(c.id, b.start, b.end, 'BOOKED');
  if (o.source === 'DIRECT') {
    const when = fmtWhen(b.start);
    notify(o.userId, 'BOOKING_CONFIRMED', `Booking confirmed: ${c.name}, ${when}`, `Your booking ${b.ref} is confirmed for ${when} (${dur} min). Pay ${b.price} MVR at the desk. Show your QR pass at check-in.`, { sms: true });
    notify(o.userId, 'BOOKING_REMINDER', `Reminder: ${c.name} in 1 hour`, `Your booking ${b.ref} starts at ${when}. Check-in opens 15 minutes before.`, { sendAt: b.start - 60 * MIN });
  }
  return b;
}
