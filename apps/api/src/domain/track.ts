import { q } from '../db.js';
import { emitUser } from '../events.js';

/** Records that an account really did a guided-tour step, once, and tells its open browser tabs. Never throws. */
export async function track(userId: string, step: string) {
  try {
    const r = await q('INSERT INTO demo_progress (user_id, step) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING step', [userId, step]);
    if (r.length) void emitUser(userId, 'DEMO_STEP', { step });
  } catch {
    /* the tour is a convenience: never fail a request because of it */
  }
}
