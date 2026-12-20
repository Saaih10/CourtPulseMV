import { MIN, iso } from './core';
import { courtById } from './catalog';
import { ME, S, audit, bumpStat, fmtWhen, notify } from './state';
import { emit } from './events';

/** Minutes after the start of a slot that a player can still check in. Matches the check-in window the scanner enforces. */
export const GRACE_MIN = 15;

/**
 * The no-show sweep. A confirmed booking whose check-in window has closed becomes NO_SHOW: it is written to the audit
 * log, counted against the player (which lowers their waitlist priority), and the player is told.
 *
 * In a real deployment this is a scheduled job. In the demo it runs before every API call and on a 30-second timer,
 * so it behaves the same whether or not anyone is looking. Demo fixtures (ids starting `b-demo`) are skipped so the
 * sample QR pass stays usable for the whole session.
 */
export function sweepNoShows(now = Date.now()): number {
  let marked = 0;
  for (const b of S.bookings) {
    if (b.status !== 'CONFIRMED' || b.id.startsWith('b-demo') || now <= b.start + GRACE_MIN * MIN) continue;
    b.status = 'NO_SHOW';
    audit({ type: 'worker' }, 'STATUS_NO_SHOW', b.courtId, b.id, { ref: b.ref, from: 'CONFIRMED', to: 'NO_SHOW', grace_minutes: GRACE_MIN });
    bumpStat(b.userId, 'noShows');
    const court = courtById.get(b.courtId);
    notify(b.userId, 'BOOKING_NO_SHOW', `Marked as a no-show: ${court?.name ?? 'court'}, ${fmtWhen(b.start)}`, `You did not check in within ${GRACE_MIN} minutes of ${fmtWhen(b.start)}, so booking ${b.ref} was marked as a no-show. No-shows lower your priority on waitlists.`);
    if (b.userId === ME.id) emit('user', { userId: ME.id, kind: 'BOOKING_NO_SHOW', data: { bookingId: b.id }, at: iso(now) });
    marked++;
  }
  return marked;
}
