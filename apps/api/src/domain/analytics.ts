import { q } from '../db.js';
import { DAY, FRI_FROM, FRI_TO, J, MIN, addDays, dowOf, hm, localDate, localMin } from '../time.js';
import { CourtRow, Rule, ruleAt } from './pricing.js';

export interface BRow { court_id: string; start_at: Date; end_at: Date; status: string; created_at: Date }

export const loadBookings = (courtIds: string[], fromMs: number, toMs: number) =>
  q<BRow>('SELECT court_id, start_at, end_at, status, created_at FROM bookings WHERE court_id = ANY($1) AND start_at >= $2 AND start_at < $3', [courtIds, new Date(fromMs).toISOString(), new Date(toMs).toISOString()]);

export function openMinutes(c: CourtRow, dow: number, hour: number) {
  const s = hour * 60;
  const e = s + 60;
  let open = Math.max(0, Math.min(e, c.closes) - Math.max(s, c.opens));
  if (dow === 5) open -= Math.max(0, Math.min(e, FRI_TO) - Math.max(s, FRI_FROM));
  return Math.max(0, open);
}

/** Day x hour utilisation: how much of the open time was booked, over the last `weeks` weeks. Friday prayer closure is "closed", not 0%. */
export function heatmap(courts: CourtRow[], rows: BRow[], weeks: number) {
  const now = Date.now();
  const from = now - weeks * 7 * DAY;
  const cells = new Map<string, { m: number; b: number; c: number; n: number }>();
  for (const r of rows) {
    const start = r.start_at.getTime();
    if (start < from || start >= now) continue;
    const startMin = localMin(start);
    const dow = dowOf(localDate(start));
    const dur = (r.end_at.getTime() - start) / MIN;
    const k0 = `${dow}:${Math.floor(startMin / 60)}`;
    const c0 = cells.get(k0) ?? { m: 0, b: 0, c: 0, n: 0 };
    if (r.status === 'CANCELLED') c0.c++;
    else {
      c0.b++;
      if (r.status === 'NO_SHOW') c0.n++;
    }
    cells.set(k0, c0);
    if (r.status === 'CANCELLED' || r.status === 'EXPIRED') continue;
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

const USED = ['CONFIRMED', 'CHECKED_IN', 'NO_SHOW'];
const byKey = (rows: BRow[]) => {
  const m = new Map<string, BRow[]>();
  for (const r of rows) {
    const k = `${r.court_id}|${localDate(r.start_at.getTime())}`;
    (m.get(k) ?? m.set(k, []).get(k)!).push(r);
  }
  return m;
};

/** Daily occupancy (% of open time booked) for the last `days` days. The input of the forecast. */
export function dailySeries(courts: CourtRow[], rows: BRow[], days: number) {
  const today = localDate(Date.now());
  const idx = byKey(rows);
  const series: { date: string; v: number }[] = [];
  for (let d = days; d >= 1; d--) {
    const date = addDays(today, -d);
    const dow = dowOf(date);
    let used = 0;
    for (const c of courts) for (const r of idx.get(`${c.id}|${date}`) ?? []) if (USED.includes(r.status)) used += (r.end_at.getTime() - r.start_at.getTime()) / MIN;
    const cap = courts.reduce((s, c) => s + (c.closes - c.opens) - (dow === 5 ? FRI_TO - FRI_FROM : 0), 0);
    series.push({ date, v: cap ? Math.min(100, (used / cap) * 100) : 0 });
  }
  return series;
}

/**
 * Advisory rate for a window, from its average utilisation (0-1) over `weeks` weeks.
 * At or above 85% full: up to +20%. At or below 35%: up to -20%. In between: no suggestion.
 * Expected lift uses price elasticity -0.6 when raising and -1.4 when cutting (assumptions, not estimates).
 */
export function suggestRate(util: number, current: number, weeks = 8): { suggested: number; lift: number; why: string; pct: number } | null {
  let pct: number;
  let why: string;
  if (util >= 0.85) {
    pct = Math.min(0.2, 0.05 + ((util - 0.85) / 0.15) * 0.1);
    why = `${Math.round(util * 100)}% full over ${weeks} weeks. A modest increase is unlikely to empty the slot.`;
  } else if (util <= 0.35) {
    pct = -Math.min(0.2, Math.max(0.05, ((0.35 - util) / 0.35) * 0.2));
    why = `Only ${Math.round(util * 100)}% full over ${weeks} weeks. An off-peak price should fill more hours.`;
  } else return null;
  const suggested = Math.round((current * (1 + pct)) / 10) * 10;
  const real = suggested / current - 1;
  const e = real > 0 ? -0.6 : -1.4;
  const nu = Math.min(1, util * (1 + e * real));
  const lift = util ? ((1 + real) * nu) / util - 1 : 0;
  if (Math.abs(real) < 0.02 || lift < 0.01) return null;
  return { suggested, lift, why, pct: real };
}

export function generatePricing(courts: CourtRow[], rows: BRow[], rules: Map<string, Rule[]>, facilityName: (id: string) => string, newId: () => string): J[] {
  const weeks = 8;
  const now = Date.now();
  const idx = byKey(rows);
  const BANDS = [420, 540, 660, 780, 900, 1020, 1140, 1260, 1380];
  const recs: J[] = [];
  for (const c of courts) {
    for (let dow = 0; dow < 7; dow++) {
      for (const bs of BANDS) {
        const be = bs === 1380 ? 1440 : bs + 120;
        let cap = Math.max(0, Math.min(be, c.closes) - Math.max(bs, c.opens));
        if (dow === 5) cap -= Math.max(0, Math.min(be, FRI_TO) - Math.max(bs, FRI_FROM));
        if (cap <= 0) continue;
        const utils: number[] = [];
        for (let w = 1; w <= weeks; w++) {
          const date = addDays(localDate(now), -w * 7 + ((dow - dowOf(localDate(now)) + 7) % 7) - 7);
          let used = 0;
          for (const r of idx.get(`${c.id}|${date}`) ?? []) {
            if (!USED.includes(r.status)) continue;
            const s = localMin(r.start_at.getTime());
            const e = s + (r.end_at.getTime() - r.start_at.getTime()) / MIN;
            used += Math.max(0, Math.min(e, be) - Math.max(s, bs));
          }
          utils.push(Math.min(1, used / cap));
        }
        const util = utils.reduce((a, b) => a + b, 0) / utils.length;
        const sdv = Math.sqrt(utils.reduce((a, u) => a + (u - util) ** 2, 0) / utils.length);
        const current = ruleAt(rules.get(c.id) ?? [], dow, bs)?.rate ?? c.rate;
        const sug = suggestRate(util, current, weeks);
        if (!sug) continue;
        recs.push({
          id: newId(), courtId: c.id, courtName: c.name, facilityName: facilityName(c.facility_id), sport: c.sport, dayOfWeek: dow, window: `${hm(bs)}–${hm(be)}`,
          startMin: bs, endMin: be, currentRateMvr: current, suggestedRateMvr: sug.suggested, expectedLiftPct: Math.round(sug.lift * 1000) / 10,
          utilizationPct: Math.round(util * 1000) / 10, confidence: sdv < 0.12 ? 'HIGH' : sdv < 0.22 ? 'MEDIUM' : 'LOW', rationale: sug.why, status: 'PENDING', advisory: true,
        });
      }
    }
  }
  const ups = recs.filter((r) => r.suggestedRateMvr > r.currentRateMvr).sort((a, b) => b.expectedLiftPct - a.expectedLiftPct);
  const downs = recs.filter((r) => r.suggestedRateMvr < r.currentRateMvr).sort((a, b) => b.expectedLiftPct - a.expectedLiftPct);
  return [...ups.slice(0, 8), ...downs.slice(0, 4)].sort((a, b) => b.expectedLiftPct - a.expectedLiftPct);
}
