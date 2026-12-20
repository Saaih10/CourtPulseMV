import type { FastifyInstance } from 'fastify';
import { pool, q } from '../src/db.js';
import { redis, startEvents } from '../src/events.js';
import { migrate } from '../src/migrate.js';
import { buildApp } from '../src/server.js';
import { seedDatabase } from '../src/seed.js';
import { startWorker } from '../src/worker.js';
import { localDate, localToUtc, addDays, hm } from '../src/time.js';

export interface Ctx { app: FastifyInstance; worker?: ReturnType<typeof startWorker> }

let started = false;
/** Boots the real app against the real database, with fresh sample data. */
export async function boot(opts: { worker?: boolean } = {}): Promise<Ctx> {
  process.env.RATE_LIMIT_MAX = '100000';
  await migrate();
  await seedDatabase();
  const stale = await redis.keys('fc:*'); // cached forecasts belong to the previous data
  if (stale.length) await redis.del(...stale);
  if (!started) {
    await startEvents();
    started = true;
  }
  const app = await buildApp();
  await app.ready();
  return { app, worker: opts.worker ? startWorker() : undefined };
}

export async function shutdown(c: Ctx) {
  await c.worker?.close();
  await c.app.close();
}

export type Res = { status: number; body: any; headers: Record<string, any> };
/** Calls the API in-process. `as` is a user id: the test signs a real session cookie for it. */
export async function call(app: FastifyInstance, method: string, url: string, o: { as?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<Res> {
  const headers: Record<string, string> = { ...(o.headers ?? {}) };
  if (o.as) headers.cookie = `cp_session=${app.jwt.sign({ sub: o.as })}`;
  const r = await app.inject({ method: method as any, url, headers, payload: o.body as any });
  let body: any = r.body;
  try {
    body = r.body ? JSON.parse(r.body) : undefined;
  } catch {
    /* plain text such as .ics or .csv */
  }
  return { status: r.statusCode, body, headers: r.headers };
}

/** Real accounts for the test, inserted directly. */
export async function makeUsers(n: number, prefix = 'tu') {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const id = `${prefix}${i}-${Math.random().toString(36).slice(2, 6)}`;
    await q("INSERT INTO users (id, email, name, role, completed, no_shows) VALUES ($1,$2,$3,'USER',10,0)", [id, `${id}@example.test`, `Tester ${i}`]);
    ids.push(id);
  }
  return ids;
}

/** A free slot on a court some days ahead, so tests never depend on the clock. */
export async function freeSlot(app: FastifyInstance, courtId = 'c-arena-1', daysAhead = 3, dur = 60) {
  const date = addDays(localDate(Date.now()), daysAhead);
  const a = await call(app, 'GET', `/api/courts/${courtId}/availability?date=${date}&duration=${dur}`);
  const slot = a.body.slots.find((s: any) => s.state === 'AVAILABLE');
  return { slot, date, start: Date.parse(slot.start) };
}

export const closePool = () => pool.end();
export { localToUtc, hm };
