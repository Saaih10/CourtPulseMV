import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Algorithm, hash } from '@node-rs/argon2';
import type { PoolClient } from 'pg';
import { auditTx } from './audit.js';
import { COURTS, FAC, PLAYERS, SAMPLE_ACCOUNTS, demand } from './catalog.js';
import { pool, q, q1, tx } from './db.js';
import { generatePricingRecs } from './domain/pricing-gen.js';
import { env } from './env.js';
import { DAY, FRI_FROM, FRI_TO, HOUR, MIN, addDays, dowOf, localDate, localMin, localToUtc, rng } from './time.js';

export const ARGON = { algorithm: Algorithm.Argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

interface Row { id: string; ref: string; courtId: string; userId: string; start: number; end: number; status: string; source: string; price: number; checkedInAt: number | null; createdAt: number }

const REF_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const pick = (n: number) => Array.from({ length: n }, () => REF_CHARS[Math.floor(Math.random() * REF_CHARS.length)]).join('');
export const newRef = () => `CP-${pick(3)}-${pick(4)}`;

/** 8 weeks of history and 2 weeks ahead, generated from a demand curve with a fixed random seed. */
function generate(now: number) {
  const rows: Row[] = [];
  const refs = new Set<string>(['CP-NOW-DEMO', 'CP-DEMO-01']);
  const uniqueRef = () => {
    let r = newRef();
    while (refs.has(r)) r = newRef();
    refs.add(r);
    return r;
  };
  let n = 0;
  const id = () => `b-s${(n++).toString(36)}`;
  const today = localDate(now);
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
            rows.push({ id: id(), ref: uniqueRef(), courtId: c.id, userId: PLAYERS[Math.floor(R() * 80)]!.id, start, end: start + dur * MIN, status: 'CANCELLED', source: 'SEED', price: (c.rate * dur) / 60, checkedInAt: null, createdAt: start - 2 * DAY });
          }
          rows.push({
            id: id(), ref: uniqueRef(), courtId: c.id, userId: mine ? 'me' : pl.id, start, end: start + dur * MIN, status: mine ? 'CHECKED_IN' : status, source: 'SEED', price: (c.rate * dur) / 60,
            checkedInAt: past && status === 'CHECKED_IN' ? start - 5 * MIN : null, createdAt: start - (cur >= 1080 ? (1 + R() * 4) * DAY : (2 + R() * 30) * HOUR),
          });
          cur += dur;
        } else cur += 60;
      }
    }
  }
  // Two bookings for the sample player: one inside its check-in window right now (so the scanner can be tried), one on Thursday.
  const active = (cid: string, s: number, e: number) => rows.some((r) => r.courtId === cid && ['CONFIRMED', 'CHECKED_IN', 'HELD'].includes(r.status) && r.start < e && r.end > s);
  const nowStart = Math.floor(now / (5 * MIN)) * 5 * MIN - 5 * MIN;
  const free = ['c-arena-3', 'c-arena-4', 'c-arena-1', 'c-central-1', 'c-central-2'].find((cid) => !active(cid, nowStart, nowStart + HOUR));
  if (free) rows.push({ id: 'b-demo-now', ref: 'CP-NOW-DEMO', courtId: free, userId: 'me', start: nowStart, end: nowStart + HOUR, status: 'CONFIRMED', source: 'DIRECT', price: 450, checkedInAt: null, createdAt: now - DAY });
  const thu = [1, 2, 3, 4, 5, 6, 7].map((i) => addDays(today, i)).find((x) => dowOf(x) === 4)!;
  const st = localToUtc(thu, 1230);
  if (!active('c-central-1', st, st + 90 * MIN)) rows.push({ id: 'b-demo-thu', ref: 'CP-DEMO-01', courtId: 'c-central-1', userId: 'me', start: st, end: st + 90 * MIN, status: 'CONFIRMED', source: 'DIRECT', price: 600, checkedInAt: null, createdAt: now - 2 * DAY });
  return rows;
}

async function insertBookings(c: PoolClient, rows: Row[]) {
  for (let i = 0; i < rows.length; i += 2000) {
    const part = rows.slice(i, i + 2000);
    await c.query(
      `INSERT INTO bookings (id, ref, court_id, user_id, start_at, end_at, status, source, price, checked_in_at, created_at)
       SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::timestamptz[], $6::timestamptz[], $7::text[], $8::text[], $9::int[], $10::timestamptz[], $11::timestamptz[])`,
      [
        part.map((r) => r.id), part.map((r) => r.ref), part.map((r) => r.courtId), part.map((r) => r.userId),
        part.map((r) => new Date(r.start).toISOString()), part.map((r) => new Date(r.end).toISOString()),
        part.map((r) => r.status), part.map((r) => r.source), part.map((r) => r.price),
        part.map((r) => (r.checkedInAt ? new Date(r.checkedInAt).toISOString() : null)), part.map((r) => new Date(r.createdAt).toISOString()),
      ],
    );
  }
}

/**
 * Puts the sample data back as new: catalogue, sample players, 8 weeks of history, 2 weeks ahead, a few waitlists.
 * Accounts that people created with Create account are kept (their history is cleared).
 */
export async function seedDatabase(now = Date.now()) {
  const sampleHash = env.demoOneClick ? null : await hash(env.samplePassword, ARGON);
  const rows = generate(now);
  await tx(async (c) => {
    await c.query('TRUNCATE bookings, waitlist_entries, audit_log, rate_rules, pricing_recs, notifications, preferences, qr_scans, idempotency_keys, demo_progress');
    await c.query('DELETE FROM courts');
    await c.query('DELETE FROM facilities');
    await c.query("UPDATE users SET completed = 0, no_shows = 0, failed_logins = 0, locked_until = NULL WHERE id NOT LIKE 'p%' AND id NOT IN ('me','u-admin','u-admin-male','u-super')");
    for (const a of SAMPLE_ACCOUNTS) {
      await c.query(
        `INSERT INTO users (id, email, name, role, region, password_hash, can_login, completed, no_shows) VALUES ($1,$2,$3,$4,$5,$6,true,$7,$8)
         ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, role = EXCLUDED.role, region = EXCLUDED.region, completed = EXCLUDED.completed, no_shows = EXCLUDED.no_shows, active = true, failed_logins = 0, locked_until = NULL`,
        [a.id, a.email, a.name, a.role, a.region, sampleHash, a.completed, a.noShows],
      );
    }
    for (const p of PLAYERS) {
      await c.query(
        `INSERT INTO users (id, email, name, role, can_login, completed, no_shows) VALUES ($1,$2,$3,'USER',false,$4,$5)
         ON CONFLICT (id) DO UPDATE SET completed = EXCLUDED.completed, no_shows = EXCLUDED.no_shows`,
        [p.id, `${p.id}@players.courtpulse.mv`, p.name, p.completed, p.noShows],
      );
    }
    // Walk-in and phone bookings belong to these two placeholder accounts; the real name is kept on the booking itself.
    for (const g of [{ id: 'walk-in', name: 'Walk-in guest' }, { id: 'phone-guest', name: 'Phone guest' }]) {
      await c.query("INSERT INTO users (id, email, name, role, can_login) VALUES ($1,$2,$3,'USER',false) ON CONFLICT (id) DO NOTHING", [g.id, `${g.id}@guests.courtpulse.mv`, g.name]);
    }
    for (const f of FAC) await c.query('INSERT INTO facilities (id, name, island, address, lat, lng) VALUES ($1,$2,$3,$4,$5,$6)', [f.id, f.name, f.island, f.address, f.lat, f.lng]);
    for (const k of COURTS) await c.query('INSERT INTO courts (id, facility_id, name, sport, surface, indoor, rate, opens, closes, pop) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [k.id, k.facilityId, k.name, k.sport, k.surface, k.indoor, k.rate, k.opens, k.closes, k.pop]);
    await insertBookings(c, rows);

    // Other players waiting on some full evening slots.
    const R = rng('waitlist');
    let e = 0;
    for (const b of rows) {
      if (b.status === 'CONFIRMED' && b.start > now + DAY && [19, 20, 21].includes(Math.floor(localMin(b.start) / 60)) && R() < 0.12) {
        for (let k = 0; k < 1 + Math.floor(R() * 3); k++) {
          const pl = PLAYERS[Math.floor(R() * 80)]!;
          await c.query(
            `INSERT INTO waitlist_entries (id, court_id, user_id, start_at, end_at, status, score, joined_at) VALUES ($1,$2,$3,$4,$5,'WAITING',$6,$7) ON CONFLICT DO NOTHING`,
            [`w-s${(e++).toString(36)}`, b.courtId, pl.id, new Date(b.start).toISOString(), new Date(b.end).toISOString(), 20 + R() * 40, new Date(now - R() * 2 * DAY).toISOString()],
          );
        }
      }
    }
    await auditTx(c, { type: 'seed' }, 'SEED_IMPORTED', null, null, { bookings: rows.length, courts: COURTS.length });
    await c.query("INSERT INTO app_meta (key, value) VALUES ('seeded_at', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [String(now)]);
  });
  // Starting suggestions for the two busiest facilities, so the pricing tab has something to review straight away.
  const seeded = await q<any>("SELECT * FROM courts WHERE facility_id IN ('f-arena','f-maafannu')");
  await generatePricingRecs(seeded);
  return { bookings: rows.length };
}

/** Seeds only when the database has no courts yet. */
export async function seedIfEmpty() {
  const has = await q1<{ n: number }>('SELECT count(*)::int AS n FROM courts');
  if (has && has.n > 0) return false;
  await seedDatabase();
  return true;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const { migrate } = await import('./migrate.js');
  await migrate();
  const force = process.argv.includes('--force');
  const done = force ? (await seedDatabase(), true) : await seedIfEmpty();
  // eslint-disable-next-line no-console
  console.log(done ? 'seeded' : 'already seeded (use --force to regenerate)');
  await pool.end();
}
