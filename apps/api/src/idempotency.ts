import type { FastifyReply, FastifyRequest } from 'fastify';
import { q, q1 } from './db.js';
import { redis } from './events.js';
import { HttpErr } from './format.js';

/**
 * Idempotency: a POST that carries an Idempotency-Key is carried out once. Repeating the same key with the same body
 * replays the first success (header `idempotent-replay: true`); the same key with a different body is refused (422).
 * Keys are scoped to the account and the path. Failures are not stored, so a failed attempt can be retried.
 */
export async function idempotent<T extends object>(req: FastifyRequest, reply: FastifyReply, scope: string, run: () => Promise<{ status: number; data: T }>) {
  const key = req.headers['idempotency-key'];
  if (typeof key !== 'string' || !key || key.length > 120) {
    const r = await run();
    return reply.code(r.status).send(r.data);
  }
  const k = `${scope}|${req.routeOptions.url}|${key}`;
  const fp = JSON.stringify(req.body ?? {});
  // Two simultaneous requests with one key must not both run: take a short Redis lock first.
  const lock = `idem-lock:${k}`;
  let got = false;
  for (let i = 0; i < 40 && !got; i++) {
    got = (await redis.set(lock, '1', 'PX', 15000, 'NX')) === 'OK';
    if (!got) await new Promise((r) => setTimeout(r, 150));
  }
  try {
    const hit = await q1<{ fingerprint: string; status: number; response: object }>('SELECT * FROM idempotency_keys WHERE key = $1', [k]);
    if (hit) {
      if (hit.fingerprint !== fp) throw new HttpErr(422, 'IDEMPOTENCY_KEY_REUSED', 'That idempotency key was already used with a different request');
      return reply.header('idempotent-replay', 'true').code(hit.status).send(hit.response);
    }
    const r = await run();
    if (r.status < 300) await q('INSERT INTO idempotency_keys (key, fingerprint, status, response) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [k, fp, r.status, JSON.stringify(r.data)]);
    return reply.code(r.status).send(r.data);
  } finally {
    if (got) await redis.del(lock);
  }
}
