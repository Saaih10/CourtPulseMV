import { Db, pool, q, q1 } from '../db.js';
import { FRI_FROM, FRI_TO, dowOf, localDate, localMin, localToUtc } from '../time.js';

export interface CourtRow { id: string; facility_id: string; name: string; sport: 'FUTSAL' | 'BADMINTON' | 'TURF_FOOTBALL'; surface: string; indoor: boolean; rate: number; opens: number; closes: number; pop: number }
export interface Rule { id: string; court_id: string; dow: number; start_min: number; end_min: number; rate: number; approved_at: Date }

export const getCourt = (id: string, db: Db = pool) => q1<CourtRow>('SELECT * FROM courts WHERE id = $1', [id], db);
export const loadRules = (courtId: string, db: Db = pool) => q<Rule>('SELECT * FROM rate_rules WHERE court_id = $1', [courtId], db);

/** Rate-rule precedence: the narrowest matching window wins; ties go to the most recently approved rule. */
export function ruleAt(rules: Rule[], dow: number, minute: number): Rule | undefined {
  let best: Rule | undefined;
  for (const x of rules) {
    if (x.dow !== dow || minute < x.start_min || minute >= x.end_min) continue;
    if (!best || x.end_min - x.start_min < best.end_min - best.start_min || (x.end_min - x.start_min === best.end_min - best.start_min && x.approved_at >= best.approved_at)) best = x;
  }
  return best;
}

/** Price of a slot in MVR: each half hour uses the rule that covers it, or the court's base rate. */
export function priceFor(c: CourtRow, start: number, dur: number, rules: Rule[]) {
  const dow = dowOf(localDate(start));
  const m0 = localMin(start);
  let t = 0;
  for (let m = 0; m < dur; m += 30) t += (ruleAt(rules, dow, m0 + m)?.rate ?? c.rate) / 2;
  return t;
}

export function rulesUsed(c: CourtRow, start: number, dur: number, rules: Rule[]) {
  const dow = dowOf(localDate(start));
  const m0 = localMin(start);
  const ids = new Set<string>();
  for (let m = 0; m < dur; m += 30) {
    const r = ruleAt(rules, dow, m0 + m);
    if (r) ids.add(r.id);
  }
  return [...ids];
}

/** The bookable start times for one court on one local date: a fixed grid from opening, minus the Friday prayer closure. */
export function templates(c: CourtRow, date: string, dur: number) {
  const out: { start: number; end: number; min: number }[] = [];
  const fri = dowOf(date) === 5;
  for (let s = c.opens; s + dur <= c.closes; s += dur) {
    if (fri && s < FRI_TO && s + dur > FRI_FROM) continue;
    out.push({ start: localToUtc(date, s), end: localToUtc(date, s + dur), min: s });
  }
  return out;
}
