import { handle } from '../routes';
import { HttpErr } from '../state';
import { resetDemo } from '../index';

/** Calls the in-browser API directly, the way the patched fetch does. */
export async function call(method: string, path: string, body: Record<string, unknown> = {}, idemKey?: string): Promise<{ status: number; data: any; replay?: boolean }> {
  try {
    const [status, data, replay] = await handle(method, new URL(path, 'http://preview.local'), body, idemKey);
    return { replay, status, data: typeof data === 'string' ? data : JSON.parse(JSON.stringify(data)) };
  } catch (err) {
    if (err instanceof HttpErr) return { status: err.status, data: { error: { code: err.code, message: err.message } } };
    throw err;
  }
}
export const signIn = (who: 'player' | 'admin' | 'super') => call('POST', '/api/auth/login', { email: `${who}@courtpulse.mv` });
export const fresh = async (who: 'player' | 'admin' | 'super' = 'player') => {
  resetDemo();
  await signIn(who);
};
/** First free slot for a court some days ahead, so tests don't depend on the clock. */
export async function freeSlot(courtId = 'c-arena-1', daysAhead = 3, duration = 60) {
  const d = new Date(Date.now() + daysAhead * 86_400_000 + 5 * 3_600_000).toISOString().slice(0, 10);
  const r = await call('GET', `/api/courts/${courtId}/availability?date=${d}&duration=${duration}`);
  const slot = r.data.slots.find((s: any) => s.state === 'AVAILABLE');
  return { slot, date: d };
}
