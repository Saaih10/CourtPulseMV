/* eslint-disable @typescript-eslint/no-explicit-any */
import { HOLD_MIN, HOUR, MIN, iso } from './core';
import { PLAYERS, courtById } from './catalog';
import { ACTIVE, Booking, ME, S, audit, fmtWhen, index, notify, overlaps, pushB, ref, uid } from './state';
import { availability, emit } from './events';
import { priceFor } from './views';

export function priority(e: { joinedAt: number }, p: { completed: number; noShows: number }, affinity: number) {
  const wait = Math.min(1, (Date.now() - e.joinedAt) / (72 * HOUR)) * 40;
  const rel = ((p.completed + 1) / (p.completed + p.noShows + 2)) * 35;
  const pen = Math.min(p.noShows * 5, 25);
  const aff = Math.min(1, affinity) * 25;
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return { score: r2(wait + rel - pen + aff), breakdown: { wait: r2(wait), reliability: r2(rel), noShowPenalty: r2(pen), affinity: r2(aff) } };
}
export const playerOf = (id: string) => (id === ME.id ? ME : PLAYERS.find((p) => p.id === id) ?? { completed: 0, noShows: 0, name: 'Player' });

// ---------------------------------------------------------------- waitlist engine
export function redistribute(courtId: string, start: number, end: number, reason: string) {
  if (start - Date.now() < 5 * MIN || overlaps(courtId, start, end)) return;
  const c = courtById.get(courtId)!;
  const price = priceFor(c, start, (end - start) / MIN);
  const cands = S.entries.filter((e) => {
    const ec = courtById.get(e.courtId)!;
    return (
      e.status === 'WAITING' &&
      (e.courtId === courtId || (e.anyCourt && ec.facilityId === c.facilityId && ec.sport === c.sport)) &&
      e.end - e.start === end - start &&
      Math.abs(e.start - start) <= e.flex * MIN &&
      (e.maxPrice == null || e.maxPrice >= price) &&
      !S.bookings.some((b) => b.userId === e.userId && ACTIVE.has(b.status) && b.start < end && b.end > start)
    );
  });
  if (!cands.length) {
    availability(courtId, start, end, 'RELEASED');
    return;
  }
  for (const e of cands) Object.assign(e, priority(e, playerOf(e.userId), e.userId === ME.id ? 0.8 : 0.3));
  cands.sort((a, b) => b.score - a.score || a.joinedAt - b.joinedAt);
  const top = cands[0]!;
  const now = Date.now();
  const b: Booking = { id: uid(), ref: ref(), courtId, userId: top.userId, start, end, status: 'HELD', source: 'WAITLIST', price, holdExpiresAt: now + HOLD_MIN * MIN, checkedInAt: null, createdAt: now, entryId: top.id };
  index(pushB(b));
  Object.assign(top, { status: 'OFFERED', offeredAt: now, offerExpiresAt: b.holdExpiresAt, offeredBookingId: b.id });
  audit({ type: 'system' }, 'BOOKING_HELD', courtId, b.id, { ref: b.ref, status: 'HELD', source: 'WAITLIST' });
  audit({ type: 'worker' }, 'WAITLIST_OFFERED', courtId, b.id, { entry_id: top.id, score: top.score, candidates: cands.length, reason, hold_minutes: HOLD_MIN });
  availability(courtId, start, end, 'HELD');
  notify(top.userId, 'WAITLIST_OFFER', `A slot opened: ${c.name}, ${fmtWhen(start)}`, `You are next on the waitlist. ${c.name} on ${fmtWhen(start)} is held for you for ${HOLD_MIN} minutes. Claim it before the hold ends or it passes to the next player.`, { sms: true });
  if (top.userId === ME.id) emit('user', { userId: ME.id, kind: 'WAITLIST_OFFER', data: { entryId: top.id, bookingId: b.id }, at: iso(now) });
  setTimeout(() => expireHold(b.id), HOLD_MIN * MIN + 500);
}
export function expireHold(bookingId: string) {
  const b = S.bookings.find((x) => x.id === bookingId);
  if (!b || b.status !== 'HELD') return;
  b.status = 'EXPIRED';
  const e = S.entries.find((x) => x.id === b.entryId);
  if (e && e.status === 'OFFERED') e.status = 'EXPIRED';
  audit({ type: 'worker' }, 'STATUS_EXPIRED', b.courtId, b.id, { ref: b.ref, from: 'HELD', to: 'EXPIRED' });
  notify(b.userId, 'WAITLIST_OFFER_EXPIRED', 'Your waitlist hold expired', `The held slot on ${fmtWhen(b.start)} passed to the next player because it was not claimed in time.`);
  if (b.userId === ME.id) emit('user', { userId: ME.id, kind: 'WAITLIST_OFFER_EXPIRED', data: { bookingId }, at: iso(Date.now()) });
  redistribute(b.courtId, b.start, b.end, 'HOLD_EXPIRED');
}
