import type { PoolClient } from 'pg';
import { q, tx, type Db } from './db.js';
import { J, canonical, sha256 } from './time.js';

export interface Actor { type: string; name?: string | null }

interface Entry { chain: string; bookingId: string | null; courtId: string | null; event: string; actorType: string; actorName: string | null; payload: J; at: number }

/** SHA-256 over canonical JSON of the entry and the previous hash. Changing any field of any past entry breaks every later hash. */
const entryHash = (prev: string | null, e: Entry) =>
  sha256(canonical({ v: 1, prev: prev ?? 'GENESIS', chain: e.chain, booking: e.bookingId, court: e.courtId, event: e.event, actor: [e.actorType, e.actorName], payload: e.payload, at: e.at }));

/**
 * Appends one entry to the court's hash chain (or the global chain). Must run inside a transaction: an advisory lock
 * per chain makes two concurrent writers take turns, so the chain never forks.
 */
export async function auditTx(c: PoolClient, actor: Actor, event: string, courtId: string | null, bookingId: string | null, payload: J = {}, at = Date.now()) {
  const chain = courtId ?? 'global';
  await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`audit:${chain}`]);
  const prev = (await c.query('SELECT hash FROM audit_log WHERE chain = $1 ORDER BY id DESC LIMIT 1', [chain])).rows[0]?.hash ?? null;
  const e: Entry = { chain, bookingId, courtId, event, actorType: actor.type, actorName: actor.name ?? null, payload, at };
  await c.query(
    'INSERT INTO audit_log (chain, at, event, actor_type, actor_name, booking_id, court_id, payload, prev_hash, hash) VALUES ($1, $2::timestamptz, $3, $4, $5, $6, $7, $8, $9, $10)',
    [chain, new Date(at).toISOString(), event, e.actorType, e.actorName, bookingId, courtId, JSON.stringify(payload), prev, entryHash(prev, e)],
  );
}

/** For events that are not part of a larger transaction. */
export const audit = (actor: Actor, event: string, courtId: string | null, bookingId: string | null, payload: J = {}) =>
  tx((c) => auditTx(c, actor, event, courtId, bookingId, payload));

/** Re-hashes every chain from its first entry and lists the ids of entries whose link or hash does not match. */
export async function verifyAudit(db?: Db) {
  const rows = await q<{ id: number; chain: string; at: Date; event: string; actor_type: string; actor_name: string | null; booking_id: string | null; court_id: string | null; payload: J; prev_hash: string | null; hash: string }>(
    'SELECT * FROM audit_log ORDER BY id',
    [],
    db,
  );
  const last = new Map<string, string | null>();
  const broken: number[] = [];
  for (const r of rows) {
    const prev = last.get(r.chain) ?? null;
    const e: Entry = { chain: r.chain, bookingId: r.booking_id, courtId: r.court_id, event: r.event, actorType: r.actor_type, actorName: r.actor_name, payload: r.payload, at: r.at.getTime() };
    if (r.prev_hash !== prev || entryHash(prev, e) !== r.hash) broken.push(r.id);
    last.set(r.chain, r.hash);
  }
  return { intact: broken.length === 0, chains: last.size, entries: rows.length, broken: broken.slice(0, 20), algorithm: 'SHA-256 over canonical JSON (sorted keys), one chain per court' };
}
