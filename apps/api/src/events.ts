import { Redis } from 'ioredis';
import { env } from './env.js';
import { J, iso } from './time.js';

/** Commands and publishing. BullMQ needs `maxRetriesPerRequest: null`. */
export const redis = new Redis(env.redisUrl, { maxRetriesPerRequest: null });
const sub = new Redis(env.redisUrl, { maxRetriesPerRequest: null });

const CHANNEL = 'cp:events';

export interface SseClient { userId: string | null; send: (event: string, data: J) => void }
const clients = new Set<SseClient>();
export const addClient = (c: SseClient) => void clients.add(c);
export const removeClient = (c: SseClient) => void clients.delete(c);
export const clientCount = () => clients.size;

/**
 * Every API process subscribes once and forwards events to its own open streams. Publishing through Redis means an
 * event raised on any instance (or by the background worker) reaches every browser, which is what "pub/sub fan-out" means.
 */
export async function startEvents() {
  await sub.subscribe(CHANNEL);
  sub.on('message', (_ch, msg) => {
    const { event, data } = JSON.parse(msg) as { event: string; data: J };
    for (const c of clients) {
      if (event === 'user' && data.userId !== c.userId) continue; // user events go only to that user
      c.send(event, data);
    }
  });
}

export const publish = (event: string, data: J) => redis.publish(CHANNEL, JSON.stringify({ event, data }));
export const availability = (courtId: string, start: number | Date, end: number | Date, change: string) =>
  publish('availability', { courtId, start: iso(start), end: iso(end), change, at: iso(Date.now()), publishedAt: Date.now() });
export const emitUser = (userId: string, kind: string, data: J = {}) => publish('user', { userId, kind, data, at: iso(Date.now()) });
