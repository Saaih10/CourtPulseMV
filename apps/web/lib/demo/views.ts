/* eslint-disable @typescript-eslint/no-explicit-any */
import { J, dowOf, iso, localDate, localMin, localToUtc } from './core';
import { Court, FRI_FROM, FRI_TO, Facility, courtById, facById } from './catalog';
import { Booking, S, ref } from './state';

export function priceFor(c: Court, start: number, dur: number) {
  const date = localDate(start);
  const dow = dowOf(date);
  const m0 = localMin(start);
  let t = 0;
  for (let m = 0; m < dur; m += 30) {
    const r = ruleAt(c.id, dow, m0 + m);
    t += (r ? r.rate : c.rate) / 2;
  }
  return t;
}

/** Rate-rule precedence: the narrowest matching window wins; ties go to the most recently approved rule. */
export function ruleAt(courtId: string, dow: number, minute: number) {
  let best: (typeof S.rules)[number] | undefined;
  for (const x of S.rules) {
    if (x.courtId !== courtId || x.dow !== dow || minute < x.start || minute >= x.end) continue;
    if (!best || x.end - x.start < best.end - best.start || (x.end - x.start === best.end - best.start && x.approvedAt >= best.approvedAt)) best = x;
  }
  return best;
}
export function rulesUsed(c: Court, start: number, dur: number) {
  const dow = dowOf(localDate(start));
  const m0 = localMin(start);
  const ids = new Set<string>();
  for (let m = 0; m < dur; m += 30) {
    const r = ruleAt(c.id, dow, m0 + m);
    if (r) ids.add(r.id);
  }
  return [...ids];
}
export function templates(c: Court, date: string, dur: number) {
  const out: { start: number; end: number; min: number }[] = [];
  const fri = dowOf(date) === 5;
  for (let s = c.opens; s + dur <= c.closes; s += dur) {
    if (fri && s < FRI_TO && s + dur > FRI_FROM) continue;
    out.push({ start: localToUtc(date, s), end: localToUtc(date, s + dur), min: s });
  }
  return out;
}
export function bookingView(b: Booking): J {
  const c = courtById.get(b.courtId)!;
  const f = facById.get(c.facilityId)!;
  return {
    id: b.id, ref: b.ref, courtId: c.id, courtName: c.name, facilityId: f.id, facilityName: f.name, sport: c.sport,
    start: iso(b.start), end: iso(b.end), status: b.status, source: b.source, priceMvr: b.price,
    holdExpiresAt: b.holdExpiresAt ? iso(b.holdExpiresAt) : null, checkedInAt: b.checkedInAt ? iso(b.checkedInAt) : null, createdAt: iso(b.createdAt),
  };
}
export function dist(lat?: number, lng?: number, f?: Facility) {
  if (lat == null || lng == null || !f) return null;
  const toR = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(toR(f.lat - lat) / 2) ** 2 + Math.cos(toR(lat)) * Math.cos(toR(f.lat)) * Math.sin(toR(f.lng - lng) / 2) ** 2;
  return Math.round(2 * 6371 * Math.asin(Math.sqrt(h)) * 100) / 100;
}
