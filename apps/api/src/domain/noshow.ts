import { auditTx } from '../audit.js';
import { q, tx } from '../db.js';
import { emitUser } from '../events.js';
import { fmtWhen } from '../format.js';
import { notify } from '../notify.js';

/** Minutes after the start of a slot that a player can still check in. Matches the check-in window the scanner enforces. */
export const GRACE_MIN = 15;

/**
 * The no-show sweep, run every 30 seconds by the background worker. A confirmed booking whose check-in window has closed
 * becomes NO_SHOW: audit-logged, counted against the player (which lowers their waitlist priority) and the player is told.
 * Demo fixtures (ids starting `b-demo`) are skipped so the sample QR pass stays usable.
 */
export async function sweepNoShows(): Promise<number> {
  const marked = await tx(async (cl) => {
    const rows = await q<{ id: string; ref: string; court_id: string; user_id: string; start_at: Date; court_name: string }>(
      `UPDATE bookings b SET status = 'NO_SHOW'
         FROM courts c
        WHERE c.id = b.court_id AND b.status = 'CONFIRMED' AND b.id NOT LIKE 'b-demo%'
          AND b.start_at + make_interval(mins => ${GRACE_MIN}) < now()
        RETURNING b.id, b.ref, b.court_id, b.user_id, b.start_at, c.name AS court_name`,
      [],
      cl,
    );
    for (const b of rows) {
      await auditTx(cl, { type: 'worker' }, 'STATUS_NO_SHOW', b.court_id, b.id, { ref: b.ref, from: 'CONFIRMED', to: 'NO_SHOW', grace_minutes: GRACE_MIN });
      await q("UPDATE users SET no_shows = no_shows + 1 WHERE id = $1 AND id NOT IN ('walk-in','phone-guest')", [b.user_id], cl);
    }
    return rows;
  });
  for (const b of marked) {
    await notify(b.user_id, 'BOOKING_NO_SHOW', `Marked as a no-show: ${b.court_name}, ${fmtWhen(b.start_at)}`, `You did not check in within ${GRACE_MIN} minutes of ${fmtWhen(b.start_at)}, so booking ${b.ref} was marked as a no-show. No-shows lower your priority on waitlists.`);
    void emitUser(b.user_id, 'BOOKING_NO_SHOW', { bookingId: b.id });
  }
  return marked.length;
}
