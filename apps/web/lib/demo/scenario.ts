/* eslint-disable @typescript-eslint/no-explicit-any */
// Demo-only scripted scenario: a busy Friday evening at one facility. It runs through the same
// booking, waitlist, audit and pricing code as the rest of the demo, so every effect is real.
import type { Court } from './catalog';
import { PLAYERS, FRI_FROM, FRI_TO } from './catalog';
import { DAY, HOUR, MIN, addDays, dowOf, hm, iso, localDate, localMin, localToUtc } from './core';
import { createBooking } from './bookings';
import { availability } from './events';
import { generatePricing } from './pricing';
import { expireHold, priority, redistribute } from './waitlist';
import { audit, index, overlaps, pushB, ref, S, uid } from './state';

export interface ScenarioStep { title: string; detail: string }
export interface ScenarioResult { facility: string; slot: string; steps: ScenarioStep[]; counts: { attempts: number; booked: number; blocked: number; offers: number; noShows: number; suggestions: number } }

/** Next Friday evening hour where one of the courts is still free. */
function pickSlot(courts: Court[]) {
  const now = Date.now();
  const today = localDate(now);
  for (let d = 0; d < 21; d++) {
    const date = addDays(today, d);
    if (dowOf(date) !== 5) continue;
    for (const h of [20, 19, 21, 18]) {
      const start = localToUtc(date, h * 60);
      if (start < now + HOUR) continue;
      for (const c of courts) if (c.closes >= (h + 1) * 60 && !overlaps(c.id, start, start + HOUR)) return { court: c, start, date };
    }
  }
  return null;
}

export function simulateBusyFriday(courts: Court[], facilityName: string, adminName: string): ScenarioResult {
  const pick = pickSlot(courts);
  if (!pick) throw new Error('No free Friday evening slot is left to simulate. Press Reset and try again.');
  const { court, start, date } = pick;
  const end = start + HOUR;
  const label = `Fri ${date.slice(5)} ${hm(localMin(start))}`;
  const steps: ScenarioStep[] = [];

  // 1. Twelve players try to book the same slot at once. Only one gets it.
  const attempts = 12;
  let booked: ReturnType<typeof createBooking> | null = null;
  let blocked = 0;
  for (let i = 0; i < attempts; i++) {
    const pl = PLAYERS[(i * 7 + 3) % PLAYERS.length]!;
    try {
      const b = createBooking({ userId: pl.id, actor: { type: 'user', name: pl.name }, courtId: court.id, start, durationMinutes: 60, source: 'DIRECT' });
      booked ??= b;
    } catch {
      blocked++;
    }
  }
  steps.push({ title: `${attempts} players tapped Book on ${court.name} at ${hm(localMin(start))}`, detail: `1 booking confirmed, ${blocked} blocked as overlaps. Zero double bookings.` });

  // 2. Three more join the waitlist.
  const now = Date.now();
  for (let i = 0; i < 3; i++) {
    const pl = PLAYERS[(i * 11 + 5) % PLAYERS.length]!;
    const e = { id: uid(), courtId: court.id, userId: pl.id, start, end, flex: 0, anyCourt: false, maxPrice: null, status: 'WAITING', joinedAt: now - (3 - i) * HOUR, ...priority({ joinedAt: now - (3 - i) * HOUR }, pl, 0.3) };
    S.entries.push(e);
    audit({ type: 'user', name: pl.name }, 'WAITLIST_JOINED', court.id, null, { entry_id: e.id, slot_start: iso(start), score: e.score });
  }
  steps.push({ title: '3 players joined the waitlist', detail: 'They are ranked by wait time, reliability and affinity.' });

  // 3. The winner cancels. The top player is offered the slot, doesn't answer, and it moves on.
  let offers = 0;
  if (booked) {
    booked.status = 'CANCELLED';
    audit({ type: 'user', name: PLAYERS[3]!.name }, 'STATUS_CANCELLED', court.id, booked.id, { ref: booked.ref, from: 'CONFIRMED', to: 'CANCELLED' });
    availability(court.id, start, end, 'RELEASED');
    redistribute(court.id, start, end, 'CANCELLED');
    offers++;
    const held = S.bookings.find((b) => b.courtId === court.id && b.start === start && b.status === 'HELD');
    if (held) {
      expireHold(held.id);
      offers++;
    }
  }
  steps.push({ title: 'The booking was cancelled and the queue moved', detail: `${offers} offers went out; the first player didn't answer, so the slot passed to the next in line (15-minute hold).` });

  // 4. Two players never show for a booking that started earlier today.
  let noShows = 0;
  const today = localDate(Date.now());
  const base = Math.floor(Date.now() / (30 * MIN)) * 30 * MIN - 2 * HOUR;
  for (const c of courts) {
    if (noShows >= 2) break;
    if (localDate(base) !== today || (dowOf(today) === 5 && localMin(base) < FRI_TO && localMin(base) + 60 > FRI_FROM)) break;
    if (c.opens > localMin(base) || overlaps(c.id, base, base + HOUR)) continue;
    const pl = PLAYERS[(noShows * 13 + 9) % PLAYERS.length]!;
    const b = pushB({ id: uid(), ref: ref(), courtId: c.id, userId: pl.id, start: base, end: base + HOUR, status: 'NO_SHOW', source: 'DIRECT', price: c.rate, holdExpiresAt: null, checkedInAt: null, createdAt: base - DAY });
    index(b);
    audit({ type: 'system' }, 'STATUS_NO_SHOW', c.id, b.id, { ref: b.ref, from: 'CONFIRMED', to: 'NO_SHOW' });
    noShows++;
  }
  steps.push({ title: noShows ? `${noShows} players did not turn up` : 'No no-shows to record this hour', detail: noShows ? 'Marked as no-shows after the check-in window closed. This feeds the no-show rate and the waitlist priority.' : 'The earlier hours today were not free to use.' });

  // 5. Fresh pricing suggestions from the busy hours.
  S.pricing = S.pricing.filter((r) => !courts.some((c) => c.id === r.courtId) || r.status !== 'PENDING');
  const recs = generatePricing(courts);
  S.pricing.unshift(...recs);
  audit({ type: 'admin', name: adminName }, 'PRICING_GENERATED', null, null, { facility: facilityName, count: recs.length, trigger: 'busy-friday scenario' });
  steps.push({ title: `${recs.length} pricing suggestions were generated`, detail: 'Advisory only. Nothing changes until an admin approves it.' });

  return { facility: facilityName, slot: `${court.name}, ${label}`, steps, counts: { attempts, booked: booked ? 1 : 0, blocked, offers, noShows, suggestions: recs.length } };
}
