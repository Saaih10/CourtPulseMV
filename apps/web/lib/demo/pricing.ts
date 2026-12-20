/* eslint-disable @typescript-eslint/no-explicit-any */
import { J, MIN, addDays, dowOf, hm, localDate, localMin } from './core';
import { Court, FRI_FROM, FRI_TO, facById } from './catalog';
import { S, uid } from './state';
import { ruleAt } from './views';

/**
 * Advisory rate for a window, from its average utilisation (0-1) over `weeks` weeks.
 * At or above 85% full: up to +20%. At or below 35%: up to -20%. In between: no suggestion.
 * Expected lift uses price elasticity -0.6 when raising and -1.4 when cutting.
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

export function generatePricing(courts: Court[]) {
  const weeks = 8;
  const now = Date.now();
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
          for (const b of S.byKey.get(`${c.id}|${date}`) ?? []) {
            if (!['CONFIRMED', 'CHECKED_IN', 'NO_SHOW'].includes(b.status)) continue;
            const s = localMin(b.start);
            const e = s + (b.end - b.start) / MIN;
            used += Math.max(0, Math.min(e, be) - Math.max(s, bs));
          }
          utils.push(Math.min(1, used / cap));
        }
        const util = utils.reduce((a, b) => a + b, 0) / utils.length;
        const sdv = Math.sqrt(utils.reduce((a, u) => a + (u - util) ** 2, 0) / utils.length);
        const current = ruleAt(c.id, dow, bs)?.rate ?? c.rate;
        const sug = suggestRate(util, current, weeks);
        if (!sug) continue;
        const { suggested, lift, why } = sug;
        recs.push({
          id: uid(), courtId: c.id, courtName: c.name, facilityName: facById.get(c.facilityId)!.name, sport: c.sport, dayOfWeek: dow, window: `${hm(bs)}–${hm(be)}`,
          startMin: bs, endMin: be, currentRateMvr: current, suggestedRateMvr: suggested, expectedLiftPct: Math.round(lift * 1000) / 10,
          utilizationPct: Math.round(util * 1000) / 10, confidence: sdv < 0.12 ? 'HIGH' : sdv < 0.22 ? 'MEDIUM' : 'LOW', rationale: why, status: 'PENDING', advisory: true,
        });
      }
    }
  }
  const ups = recs.filter((r) => r.suggestedRateMvr > r.currentRateMvr).sort((a, b) => b.expectedLiftPct - a.expectedLiftPct);
  const downs = recs.filter((r) => r.suggestedRateMvr < r.currentRateMvr).sort((a, b) => b.expectedLiftPct - a.expectedLiftPct);
  return [...ups.slice(0, 8), ...downs.slice(0, 4)].sort((a, b) => b.expectedLiftPct - a.expectedLiftPct);
}
