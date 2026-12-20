import { Queue } from 'bullmq';
import { HOLD_MIN, MIN } from './time.js';
import { redis } from './events.js';

/** Background jobs: waitlist hold expiry, scheduled reminders and the no-show sweep. Processed by worker.ts. */
export const jobs = new Queue('cp-jobs', { connection: redis });

export const holdKey = (bookingId: string) => `hold:${bookingId}`;

/**
 * A waitlist hold lives in Redis with a time-to-live and is backed by a delayed job. If the player does not claim it
 * in time, the job fires, the hold expires, and the slot cascades to the next player.
 */
export async function scheduleHold(bookingId: string, userId: string, ms = HOLD_MIN * MIN) {
  await redis.set(holdKey(bookingId), userId, 'PX', ms);
  await jobs.add('hold-expire', { bookingId }, { delay: ms + 500, jobId: `hold-${bookingId}`, removeOnComplete: true, removeOnFail: 100 });
}

export async function cancelHold(bookingId: string) {
  await redis.del(holdKey(bookingId));
  const j = await jobs.getJob(`hold-${bookingId}`);
  await j?.remove().catch(() => {});
}

export async function scheduleReminder(notificationId: string, at: number) {
  await jobs.add('reminder', { notificationId }, { delay: Math.max(0, at - Date.now()), jobId: `rem-${notificationId}`, removeOnComplete: true, removeOnFail: 100 });
}

/** Hands the work to the background worker, as a real deployment would. */
export const scheduleRedistribute = (courtId: string, start: number | Date, end: number | Date, reason: string, delayMs = 300) =>
  jobs.add('redistribute', { courtId, start: +new Date(start), end: +new Date(end), reason }, { delay: delayMs, removeOnComplete: true, removeOnFail: 100 });

export async function scheduleRecurring() {
  await jobs.upsertJobScheduler('no-show-sweep', { every: 30_000 }, { name: 'no-show-sweep' });
}
