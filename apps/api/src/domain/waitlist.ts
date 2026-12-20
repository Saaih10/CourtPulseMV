import { auditTx } from '../audit.js';
import { EXCLUSION_VIOLATION, q, tx } from '../db.js';
import { availability, emitUser } from '../events.js';
import { fmtWhen } from '../format.js';
import { notify } from '../notify.js';
import { scheduleHold } from '../queue.js';
import { HOLD_MIN, HOUR, MIN } from '../time.js';
import { ACTIVE } from './bookings.js';
import { getCourt, loadRules, priceFor } from './pricing.js';

/**
 * Waitlist priority, a deterministic score out of about 100:
 *   wait (0-40)       how long they have waited, capped at 72 hours
 *   reliability (0-35) share of their sessions they actually turned up for
 *   no-show penalty (0-25) five points per no-show
 *   affinity (0-25)   how often they play at this facility
 */
export function priority(joinedAt: number, p: { completed: number; noShows: number }, affinity: number, now = Date.now()) {
  const wait = Math.min(1, (now - joinedAt) / (72 * HOUR)) * 40;
  const rel = ((p.completed + 1) / (p.completed + p.noShows + 2)) * 35;
  const pen = Math.min(p.noShows * 5, 25);
  const aff = Math.min(1, affinity) * 25;
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return { score: r2(wait + rel - pen + aff), breakdown: { wait: r2(wait), reliability: r2(rel), noShowPenalty: r2(pen), affinity: r2(aff) } };
}

/**
 * A slot has just been released. Offer it to the best waiting player with a 15-minute hold.
 * The hold is a HELD booking row, so the same database constraint that stops double bookings also stops two
 * workers from offering one slot to two players.
 */
export async function redistribute(courtId: string, start: number, end: number, reason: string) {
  if (start - Date.now() < 5 * MIN) return;
  const c = await getCourt(courtId);
  if (!c) return;
  const price = priceFor(c, start, (end - start) / MIN, await loadRules(c.id));
  const startIso = new Date(start).toISOString();
  const endIso = new Date(end).toISOString();

  const offer = await tx(async (cl) => {
    const taken = await q("SELECT 1 FROM bookings WHERE court_id = $1 AND status = ANY($2) AND start_at < $4 AND end_at > $3 LIMIT 1", [courtId, ACTIVE, startIso, endIso], cl);
    if (taken.length) return null;
    const cands = await q<{ id: string; user_id: string; joined_at: Date; completed: number; no_shows: number; fac_plays: number }>(
      `SELECT e.id, e.user_id, e.joined_at, u.completed, u.no_shows,
              (SELECT count(*)::int FROM bookings b JOIN courts bc ON bc.id = b.court_id
                WHERE b.user_id = e.user_id AND bc.facility_id = $5 AND b.status IN ('CHECKED_IN','CONFIRMED','NO_SHOW')) AS fac_plays
         FROM waitlist_entries e
         JOIN users u ON u.id = e.user_id
         JOIN courts ec ON ec.id = e.court_id
        WHERE e.status = 'WAITING'
          AND (e.court_id = $1 OR (e.any_court AND ec.facility_id = $5 AND ec.sport = $6))
          AND e.end_at - e.start_at = $4::timestamptz - $3::timestamptz
          AND abs(extract(epoch FROM (e.start_at - $3::timestamptz))) / 60 <= e.flex_minutes
          AND (e.max_price IS NULL OR e.max_price >= $7)
          AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.user_id = e.user_id AND b.status = ANY($2) AND b.start_at < $4 AND b.end_at > $3)
        FOR UPDATE OF e SKIP LOCKED`,
      [courtId, ACTIVE, startIso, endIso, c.facility_id, c.sport, price],
      cl,
    );
    if (!cands.length) return null;
    const ranked = cands
      .map((e) => ({ e, ...priority(e.joined_at.getTime(), { completed: e.completed, noShows: e.no_shows }, e.fac_plays / 6) }))
      .sort((a, b) => b.score - a.score || a.e.joined_at.getTime() - b.e.joined_at.getTime());
    const top = ranked[0]!;
    const bookingId = `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const expires = Date.now() + HOLD_MIN * MIN;
    await cl.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`court:${courtId}`]); // same per-court turn-taking as createBooking
    await cl.query('SAVEPOINT hold');
    try {
      const ref = (await import('../seed.js')).newRef();
      await q(
        `INSERT INTO bookings (id, ref, court_id, user_id, start_at, end_at, status, source, price, hold_expires_at, entry_id) VALUES ($1,$2,$3,$4,$5,$6,'HELD','WAITLIST',$7,$8,$9)`,
        [bookingId, ref, courtId, top.e.user_id, startIso, endIso, price, new Date(expires).toISOString(), top.e.id],
        cl,
      );
      await q("UPDATE waitlist_entries SET status = 'OFFERED', offered_at = now(), offer_expires_at = $2, offered_booking_id = $3, score = $4, breakdown = $5 WHERE id = $1", [top.e.id, new Date(expires).toISOString(), bookingId, top.score, JSON.stringify(top.breakdown)], cl);
      await auditTx(cl, { type: 'system' }, 'BOOKING_HELD', courtId, bookingId, { ref, status: 'HELD', source: 'WAITLIST' });
      await auditTx(cl, { type: 'worker' }, 'WAITLIST_OFFERED', courtId, bookingId, { entry_id: top.e.id, score: top.score, candidates: cands.length, reason, hold_minutes: HOLD_MIN });
    } catch (err: any) {
      if (err.code === EXCLUSION_VIOLATION) {
        await cl.query('ROLLBACK TO SAVEPOINT hold'); // another worker offered it first
        return null;
      }
      throw err;
    }
    return { bookingId, userId: top.e.user_id, entryId: top.e.id };
  });

  if (!offer) {
    void availability(courtId, start, end, 'RELEASED');
    return;
  }
  await scheduleHold(offer.bookingId, offer.userId);
  void availability(courtId, start, end, 'HELD');
  await notify(offer.userId, 'WAITLIST_OFFER', `A slot opened: ${c.name}, ${fmtWhen(start)}`, `You are next on the waitlist. ${c.name} on ${fmtWhen(start)} is held for you for ${HOLD_MIN} minutes. Claim it before the hold ends or it passes to the next player.`, { sms: true });
  void emitUser(offer.userId, 'WAITLIST_OFFER', { entryId: offer.entryId, bookingId: offer.bookingId });
}

/** The hold ran out unclaimed: free the slot and offer it to the next player. */
export async function expireHold(bookingId: string) {
  const r = await tx(async (cl) => {
    const rows = await q<{ court_id: string; user_id: string; start_at: Date; end_at: Date; ref: string; entry_id: string | null }>(
      "UPDATE bookings SET status = 'EXPIRED' WHERE id = $1 AND status = 'HELD' RETURNING court_id, user_id, start_at, end_at, ref, entry_id",
      [bookingId],
      cl,
    );
    const b = rows[0];
    if (!b) return null;
    if (b.entry_id) await q("UPDATE waitlist_entries SET status = 'EXPIRED' WHERE id = $1 AND status = 'OFFERED'", [b.entry_id], cl);
    await auditTx(cl, { type: 'worker' }, 'STATUS_EXPIRED', b.court_id, bookingId, { ref: b.ref, from: 'HELD', to: 'EXPIRED' });
    return b;
  });
  if (!r) return;
  await notify(r.user_id, 'WAITLIST_OFFER_EXPIRED', 'Your waitlist hold expired', `The held slot on ${fmtWhen(r.start_at)} passed to the next player because it was not claimed in time.`);
  void emitUser(r.user_id, 'WAITLIST_OFFER_EXPIRED', { bookingId });
  await redistribute(r.court_id, r.start_at.getTime(), r.end_at.getTime(), 'HOLD_EXPIRED');
}
