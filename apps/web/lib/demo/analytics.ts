/* eslint-disable @typescript-eslint/no-explicit-any */
import { DAY, MIN, addDays, dowOf, hm, localDate, localMin } from './core';
import { COURTS, Court, FRI_FROM, FRI_TO } from './catalog';
import { S, inScope } from './state';

// ---------------------------------------------------------------- analytics
export function facilityCourts(scope: string[] | null, facilityId?: string) {
  return COURTS.filter((c) => (facilityId ? c.facilityId === facilityId : inScope(scope, c.facilityId)));
}
export function openMinutes(c: Court, dow: number, hour: number) {
  const s = hour * 60;
  const e = s + 60;
  let open = Math.max(0, Math.min(e, c.closes) - Math.max(s, c.opens));
  if (dow === 5) open -= Math.max(0, Math.min(e, FRI_TO) - Math.max(s, FRI_FROM));
  return Math.max(0, open);
}
export function heatmap(courts: Court[], weeks: number) {
  const now = Date.now();
  const from = now - weeks * 7 * DAY;
  const ids = new Set(courts.map((c) => c.id));
  const cells = new Map<string, { m: number; b: number; c: number; n: number }>();
  for (const b of S.bookings) {
    if (!ids.has(b.courtId) || b.start < from || b.start >= now) continue;
    const startMin = localMin(b.start);
    const dow = dowOf(localDate(b.start));
    const dur = (b.end - b.start) / MIN;
    const sh = Math.floor(startMin / 60);
    const k0 = `${dow}:${sh}`;
    const c0 = cells.get(k0) ?? { m: 0, b: 0, c: 0, n: 0 };
    if (b.status === 'CANCELLED') c0.c++;
    else {
      c0.b++;
      if (b.status === 'NO_SHOW') c0.n++;
    }
    cells.set(k0, c0);
    if (b.status === 'CANCELLED') continue;
    for (let m = startMin; m < startMin + dur; m += 30) {
      const k = `${dow}:${Math.floor(m / 60)}`;
      const x = cells.get(k) ?? { m: 0, b: 0, c: 0, n: 0 };
      x.m += 30;
      cells.set(k, x);
    }
  }
  const out = [];
  for (let dow = 0; dow < 7; dow++)
    for (let h = 7; h <= 23; h++) {
      const cap = courts.reduce((s, c) => s + openMinutes(c, dow, h), 0) * weeks;
      const x = cells.get(`${dow}:${h}`);
      out.push({ dow, hour: h, label: hm(h * 60), closed: cap === 0, utilizationPct: cap ? Math.min(100, Math.round(((x?.m ?? 0) / cap) * 1000) / 10) : null, bookings: x?.b ?? 0, cancellations: x?.c ?? 0, noShows: x?.n ?? 0 });
    }
  return { weeks, hours: { from: 7, to: 23 }, courts: courts.length, cells: out };
}
export function dailySeries(courts: Court[], days: number) {
  const today = localDate(Date.now());
  const ids = new Set(courts.map((c) => c.id));
  const series: { date: string; v: number }[] = [];
  for (let d = days; d >= 1; d--) {
    const date = addDays(today, -d);
    const dow = dowOf(date);
    let used = 0;
    for (const c of courts) for (const b of S.byKey.get(`${c.id}|${date}`) ?? []) if (ids.has(b.courtId) && ['CONFIRMED', 'CHECKED_IN', 'NO_SHOW'].includes(b.status)) used += (b.end - b.start) / MIN;
    const cap = courts.reduce((s, c) => s + (c.closes - c.opens) - (dow === 5 ? FRI_TO - FRI_FROM : 0), 0);
    series.push({ date, v: cap ? Math.min(100, (used / cap) * 100) : 0 });
  }
  return series;
}
