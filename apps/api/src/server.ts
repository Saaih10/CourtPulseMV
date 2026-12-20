import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import Fastify from 'fastify';
import { registerAuth } from './auth.js';
import { pool } from './db.js';
import { env } from './env.js';
import { addClient, redis, removeClient, startEvents } from './events.js';
import { HttpErr } from './format.js';
import { migrate } from './migrate.js';
import { playerRoutes } from './routes/player.js';
import { waitlistRoutes } from './routes/waitlist.js';
import { adminRoutes } from './routes/admin.js';
import { seedIfEmpty } from './seed.js';
import { iso } from './time.js';
import { startWorker } from './worker.js';

export async function buildApp() {
  const app = Fastify({ logger: false, trustProxy: true, bodyLimit: 256 * 1024 });
  await app.register(cors, { origin: env.corsOrigin, credentials: true });
  // API rate limiting, counted in Redis so it holds across several API processes.
  await app.register(rateLimit, { global: true, max: Number(process.env.RATE_LIMIT_MAX ?? 1200), timeWindow: '1 minute', redis });
  await registerAuth(app);

  app.setErrorHandler((err: any, req, reply) => {
    if (err instanceof HttpErr) return reply.code(err.status).send({ error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) } });
    if (err.statusCode === 429) return reply.code(429).send({ error: { code: 'RATE_LIMITED', message: 'Too many requests. Slow down and try again.' } });
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: { code: 'BAD_REQUEST', message: err.message } });
    console.error(`[500] ${req.method} ${req.url}`, err); // server-side only: the client never sees internals
    return reply.code(500).send({ error: { code: 'INTERNAL', message: 'Something went wrong. Try again.' } }); // never leak internals
  });
  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Not found' } }));

  app.get('/health', async () => ({ ok: true }));

  // Server-Sent Events: availability changes for everyone, plus private events (waitlist offers and so on) for the signed-in user.
  app.get('/api/stream/availability', (req, reply) => {
    reply.hijack();
    const res = reply.raw;
    const origin = req.headers.origin;
    res.writeHead(200, {
      'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no',
      ...(origin && origin === env.corsOrigin ? { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true' } : {}),
    });
    const send = (event: string, data: object) => void res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    const client = { userId: req.account?.id ?? null, send };
    addClient(client);
    send('hello', { connectedAt: iso(Date.now()), courts: 'all', user: !!req.account });
    const ping = setInterval(() => res.write(': ping\n\n'), 15000);
    req.raw.on('close', () => {
      clearInterval(ping);
      removeClient(client);
    });
  });

  await app.register(playerRoutes);
  await app.register(waitlistRoutes);
  await app.register(adminRoutes);
  return app;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  await migrate();
  if (await seedIfEmpty()) console.log('seeded sample data');
  await startEvents();
  if (process.env.WORKER !== '0') startWorker();
  const app = await buildApp();
  await app.listen({ port: env.port, host: '0.0.0.0' });
  console.log(`CourtPulse API listening on :${env.port}`);
  const stop = async () => {
    await app.close();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
