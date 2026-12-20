/* eslint-disable @typescript-eslint/no-explicit-any */
import { DAY, HOUR, MIN, addDays, dowOf, localDate, localMin, localToUtc, rng } from './core';
import { COURTS, FRI_FROM, FRI_TO, PLAYERS, demand } from './catalog';
import { Booking, S, audit, index, me, overlaps, pushB, ref, uid } from './state';

export function generate() {
  const today = localDate(Date.now());
  const now = Date.now();
  for (let d = -56; d <= 13; d++) {
    const date = addDays(today, d);
    const dow = dowOf(date);
    for (const c of COURTS) {
      const R = rng(`${c.id}|${date}`);
      let cur = c.opens;
      while (cur + 60 <= c.closes) {
        if (dow === 5 && cur < FRI_TO && cur + 60 > FRI_FROM) {
          cur = FRI_TO;
          continue;
        }
        const dur = c.sport === 'TURF_FOOTBALL' && R() < 0.45 ? 90 : 60;
        if (cur + dur > c.closes || (dow === 5 && cur < FRI_FROM && cur + dur > FRI_FROM)) {
          cur += 30;
          continue;
        }
        const start = localToUtc(date, cur);
        const mine = c.id === 'c-arena-2' && dow === 2 && cur === 1200 && start < now;
        let p = Math.min(0.99, demand(c.sport, dow, Math.floor(cur / 60)) * c.pop * (1 + (d + 56) * 0.003));
        if (d > 0) p *= Math.max(0.25, 0.85 - d * 0.07);
        if (mine || R() < p) {
          const pl = PLAYERS[Math.floor(R() * PLAYERS.length)]!;
          const past = start + dur * MIN < now;
          const status = start > now ? 'CONFIRMED' : R() < (pl.noShows ? 0.85 : 0.96) ? 'CHECKED_IN' : 'NO_SHOW';
          if (R() < 0.07) {
            index(pushB({ id: uid(), ref: ref(), courtId: c.id, userId: PLAYERS[Math.floor(R() * 80)]!.id, start, end: start + dur * MIN, status: 'CANCELLED', source: 'SEED', price: (c.rate * dur) / 60, holdExpiresAt: null, checkedInAt: null, createdAt: start - 2 * DAY }));
          }
          index(
            pushB({
              id: uid(), ref: ref(), courtId: c.id, userId: mine ? 'me' : pl.id, start, end: start + dur * MIN,
              status: mine ? 'CHECKED_IN' : (status as Booking['status']), source: 'SEED', price: (c.rate * dur) / 60,
              holdExpiresAt: null, checkedInAt: past && status === 'CHECKED_IN' ? start - 5 * MIN : null,
              createdAt: start - (cur >= 1080 ? (1 + R() * 4) * DAY : (2 + R() * 30) * HOUR),
            }),
          );
          cur += dur;
        } else cur += 60;
      }
    }
  }
  // A booking of yours that is inside its check-in window right now, so the scanner can be tried.
  const nowStart = Math.floor(now / (5 * MIN)) * 5 * MIN - 5 * MIN;
  const free = ['c-arena-3', 'c-arena-4', 'c-arena-1', 'c-central-1', 'c-central-2'].find((cid) => !overlaps(cid, nowStart, nowStart + HOUR));
  if (free) index(pushB({ id: 'b-demo-now', ref: 'CP-NOW-DEMO', courtId: free, userId: 'me', start: nowStart, end: nowStart + HOUR, status: 'CONFIRMED', source: 'DIRECT', price: 450, holdExpiresAt: null, checkedInAt: null, createdAt: now - DAY }));
  // Upcoming booking for you.
  const thu = [1, 2, 3, 4, 5, 6, 7].map((i) => addDays(today, i)).find((x) => dowOf(x) === 4)!;
  const st = localToUtc(thu, 1230);
  if (!overlaps('c-central-1', st, st + 90 * MIN)) index(pushB({ id: 'b-demo-thu', ref: 'CP-DEMO-01', courtId: 'c-central-1', userId: 'me', start: st, end: st + 90 * MIN, status: 'CONFIRMED', source: 'DIRECT', price: 600, holdExpiresAt: null, checkedInAt: null, createdAt: now - 2 * DAY }));
  // Other players waiting on some full evening slots.
  const R = rng('waitlist');
  for (const b of S.bookings) {
    if (b.status === 'CONFIRMED' && b.start > now + DAY && [19, 20, 21].includes(Math.floor(localMin(b.start) / 60)) && R() < 0.12) {
      for (let k = 0; k < 1 + Math.floor(R() * 3); k++) {
        const pl = PLAYERS[Math.floor(R() * 80)]!;
        S.entries.push({ id: uid(), courtId: b.courtId, userId: pl.id, start: b.start, end: b.end, flex: 0, anyCourt: false, maxPrice: null, status: 'WAITING', score: 20 + R() * 40, breakdown: {}, joinedAt: now - R() * 2 * DAY });
      }
    }
  }
  audit({ type: 'seed' }, 'SEED_IMPORTED', null, null, { bookings: S.bookings.length, courts: COURTS.length });
}
