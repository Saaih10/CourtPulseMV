import { randomUUID } from 'node:crypto';
import { Db, pool, q } from '../db.js';
import { DAY } from '../time.js';
import { generatePricing, loadBookings } from './analytics.js';
import { CourtRow, Rule } from './pricing.js';

/**
 * Builds fresh advisory price suggestions for these courts from the last eight weeks of bookings, replacing any that
 * are still pending. Approved and dismissed ones are left alone. Nothing changes a price until an admin approves it.
 */
export async function generatePricingRecs(courts: CourtRow[], db: Db = pool) {
  const now = Date.now();
  const ids = courts.map((c) => c.id);
  const rows = await loadBookings(ids, now - 64 * DAY, now);
  const rules = new Map<string, Rule[]>();
  for (const r of await q<Rule>('SELECT * FROM rate_rules WHERE court_id = ANY($1)', [ids], db)) (rules.get(r.court_id) ?? rules.set(r.court_id, []).get(r.court_id)!).push(r);
  const names = new Map((await q<{ id: string; name: string }>('SELECT id, name FROM facilities', [], db)).map((f) => [f.id, f.name]));
  const recs = generatePricing(courts, rows, rules, (id) => names.get(id) ?? id, () => `pr-${randomUUID().slice(0, 12)}`);
  await q("DELETE FROM pricing_recs WHERE court_id = ANY($1) AND status = 'PENDING'", [ids], db);
  for (const r of recs) await q('INSERT INTO pricing_recs (id, court_id, data) VALUES ($1,$2,$3)', [r.id, r.courtId, JSON.stringify(r)], db);
  return recs;
}
