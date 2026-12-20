import { Worker } from 'bullmq';
import { auditTx } from './audit.js';
import { q, q1, tx } from './db.js';
import { availability, redis } from './events.js';
import { deliver } from './notify.js';
import { expireHold, redistribute } from './domain/waitlist.js';
import { sweepNoShows } from './domain/noshow.js';
import { scheduleRecurring } from './queue.js';

/** Demo preview only: the sample player holding a slot cancels it, so a waitlist offer can be seen without waiting. */
async function demoHolderCancels(bookingId: string) {
  const r = await tx(async (cl) => {
    const rows = await q<any>("UPDATE bookings SET status = 'CANCELLED' WHERE id = $1 AND status = 'CONFIRMED' RETURNING *", [bookingId], cl);
    if (!rows[0]) return null;
    const u = await q1<{ name: string }>('SELECT name FROM users WHERE id = $1', [rows[0].user_id], cl);
    await auditTx(cl, { type: 'user', name: u?.name }, 'STATUS_CANCELLED', rows[0].court_id, rows[0].id, { ref: rows[0].ref, from: 'CONFIRMED', to: 'CANCELLED' });
    return rows[0];
  });
  if (!r) return;
  void availability(r.court_id, r.start_at, r.end_at, 'RELEASED');
  await redistribute(r.court_id, r.start_at.getTime(), r.end_at.getTime(), 'CANCELLED');
}

/**
 * The background worker. It runs inside the API process by default (set WORKER=0 and run `tsx src/worker-main.ts`
 * to run it on its own). Jobs: hold expiry (the cascade), scheduled reminders, redistribution after a cancellation,
 * and the no-show sweep.
 */
export function startWorker() {
  const w = new Worker(
    'cp-jobs',
    async (job) => {
      switch (job.name) {
        case 'hold-expire':
          return expireHold(job.data.bookingId);
        case 'reminder':
          return deliver(job.data.notificationId);
        case 'redistribute':
          return redistribute(job.data.courtId, job.data.start, job.data.end, job.data.reason);
        case 'no-show-sweep':
          return sweepNoShows();
        case 'demo-holder-cancels':
          return demoHolderCancels(job.data.bookingId);
        default:
          return undefined;
      }
    },
    { connection: redis, concurrency: 8 },
  );
  w.on('failed', (job, err) => console.error(`job ${job?.name} failed:`, err.message));
  w.on('error', (err) => console.error('worker error:', err.message)); // a Redis hiccup must not take the API down
  void scheduleRecurring();
  return w;
}
