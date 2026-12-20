import { q } from '../db.js';
import { env } from '../env.js';
import { J } from '../time.js';

export interface Candidate {
  courtId: string; courtName: string; facilityId: string; facilityName: string; island: string; sport: string; surface: string; indoor: boolean;
  lat: number; lng: number; distanceKm: number | null; available: boolean; alternativeStart: string | null; priceMvr: number; rate: number; pop: number;
}
export interface History { courtId: string; facilityId: string; sport: string; dow: number; hour: number; n: number }
export interface Prefs { sport: string | null; window: string; maxPrice: number | null }

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** What the player has actually booked before: by court, weekday and hour. A new account has none, and the ranking copes with that. */
export const userHistory = (userId: string) =>
  q<History>(
    `SELECT b.court_id AS "courtId", c.facility_id AS "facilityId", c.sport,
            extract(dow FROM b.start_at AT TIME ZONE 'Indian/Maldives')::int AS dow,
            extract(hour FROM b.start_at AT TIME ZONE 'Indian/Maldives')::int AS hour, count(*)::int AS n
       FROM bookings b JOIN courts c ON c.id = b.court_id
      WHERE b.user_id = $1 AND b.status IN ('CHECKED_IN','CONFIRMED','NO_SHOW') AND b.start_at < now() + interval '14 days'
      GROUP BY 1, 2, 3, 4, 5`,
    [userId],
  );

/** Who booked which court how often: the matrix the collaborative signal is computed from. */
export const interactionMatrix = () =>
  q<{ u: string; c: string; n: number }>(
    "SELECT user_id AS u, court_id AS c, count(*)::int AS n FROM bookings WHERE status IN ('CHECKED_IN','CONFIRMED') GROUP BY 1, 2",
  );

const inWindow = (win: string, hour: number) => win === 'any' || (win === 'morning' ? hour < 12 : win === 'afternoon' ? hour >= 12 && hour < 17 : hour >= 17);

/** The rule-based ranking. Used when the analytics service is slow or down, and as the cold-start baseline. */
export function ruleBased(cands: Candidate[], hist: History[], prefs: Prefs, req: { dow: number; hour: number }) {
  const prices = cands.map((c) => c.rate).sort((a, b) => a - b);
  const med = prices[Math.floor(prices.length / 2)] ?? 1;
  const facPlays = (f: string) => hist.filter((h) => h.facilityId === f).reduce((s, h) => s + h.n, 0);
  const courtPlays = (c: string) => hist.filter((h) => h.courtId === c).reduce((s, h) => s + h.n, 0);
  return cands.map((c) => {
    const familiar = Math.min(1, facPlays(c.facilityId) / 6);
    const habitN = hist.filter((h) => h.facilityId === c.facilityId && h.dow === req.dow && h.hour === req.hour).reduce((s, h) => s + h.n, 0);
    const habit = Math.min(1, habitN / 3);
    const likesSport = !!prefs.sport && c.sport === prefs.sport;
    const inBudget = prefs.maxPrice != null && c.rate <= prefs.maxPrice;
    const score =
      0.3 * (c.available ? 1 : 0.45) +
      0.25 * (c.distanceKm == null ? 0.5 : Math.exp(-c.distanceKm / 2.5)) +
      0.25 * (0.35 + 0.45 * familiar) * c.pop +
      0.1 * habit +
      0.1 * Math.max(0, Math.min(1, 1 - (c.rate - med) / med)) +
      0.12 * (likesSport ? 1 : 0) + 0.08 * (prefs.window !== 'any' && inWindow(prefs.window, req.hour) ? 1 : 0) + 0.06 * (inBudget ? 1 : 0);
    const reasons: string[] = [];
    if (likesSport) reasons.push('Your preferred sport');
    if (inBudget) reasons.push('Within your budget');
    if (!c.available && c.alternativeStart) reasons.push(`Free at ${c.alternativeStart} instead`);
    if (habitN >= 2) reasons.push(`Matches your usual ${DOW[req.dow]} ${String(req.hour).padStart(2, '0')}:00`);
    else if (courtPlays(c.courtId) >= 2 || facPlays(c.facilityId) >= 3) reasons.push('You play here often');
    if (c.distanceKm != null && c.distanceKm <= 1.5) reasons.push(`${c.distanceKm.toFixed(1)} km away`);
    if (c.available && c.pop < 0.9) reasons.push('Usually quiet at this time');
    if (c.rate <= 0.9 * med) reasons.push('Good value nearby');
    return { courtId: c.courtId, score: Math.round(score * 1000) / 1000, reasons: reasons.slice(0, 2) };
  });
}

/**
 * Ranks candidates with the Python analytics service (content + collaborative + spatial). If it is slow, down or returns
 * nonsense, the rule-based ranking answers instead, so the page never waits on or breaks because of the service.
 */
export async function rank(userId: string | null, cands: Candidate[], prefs: Prefs, req: { dow: number; hour: number }): Promise<{ engine: 'ai' | 'rules'; modelVersion: string | null; scores: { courtId: string; score: number; reasons: string[] }[] }> {
  const hist = userId ? await userHistory(userId) : [];
  try {
    const res = await fetch(`${env.analyticsUrl}/recommend`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ user: { id: userId, history: hist }, interactions: (await interactionMatrix()).map((r) => [r.u, r.c, r.n]), candidates: cands, prefs, requested: req }),
      signal: AbortSignal.timeout(env.analyticsTimeoutMs),
    });
    if (!res.ok) throw new Error(`analytics ${res.status}`);
    const body = (await res.json()) as J;
    if (!Array.isArray(body.scores) || body.scores.length !== cands.length) throw new Error('analytics returned an unexpected shape');
    return { engine: 'ai', modelVersion: String(body.modelVersion ?? 'hybrid'), scores: body.scores };
  } catch {
    return { engine: 'rules', modelVersion: null, scores: ruleBased(cands, hist, prefs, req) };
  }
}
