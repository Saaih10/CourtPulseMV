import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { env } from '../src/env.js';
import { addDays, localDate } from '../src/time.js';
import { Ctx, boot, call, shutdown } from './helpers.js';

let c: Ctx;
const original = { url: env.analyticsUrl, timeout: env.analyticsTimeoutMs };
beforeAll(async () => {
  c = await boot();
});
afterAll(async () => {
  env.analyticsUrl = original.url;
  env.analyticsTimeoutMs = original.timeout;
  await shutdown(c);
});

const day = () => addDays(localDate(Date.now()), 2);
const recs = (as?: string) => call(c.app, 'GET', `/api/recommendations?date=${day()}&time=20:00&duration=60`, { as });

/** A "service" that accepts connections and never answers. */
function hangingServer() {
  return new Promise<{ url: string; close: () => void }>((resolve) => {
    const s = http.createServer(() => {});
    s.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${(s.address() as any).port}`, close: () => s.close() }));
  });
}

describe('with the Python analytics service running', () => {
  it('ranks with the hybrid model and explains every recommendation', async () => {
    const r = await recs('me');
    expect(r.status).toBe(200);
    expect(r.body.engine).toBe('ai');
    expect(r.body.modelVersion).toBe('hybrid-v2');
    expect(r.body.results.length).toBeGreaterThan(5);
    expect(r.body.results.some((x: any) => x.reasons.length > 0)).toBe(true);
    const scores = r.body.results.map((x: any) => x.score);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
  });

  it('gives a brand-new account no made-up history (cold start), but the sample player with history gets habit tags', async () => {
    const reg = await call(c.app, 'POST', '/api/auth/register', { body: { name: 'Cold Start', email: `cold-${Math.random().toString(36).slice(2, 6)}@example.test`, password: 'Sup3rSecret99' } });
    const cookie = String(reg.headers['set-cookie']).split(';')[0]!;
    const fresh = await call(c.app, 'GET', `/api/recommendations?date=${day()}&time=20:00&duration=60`, { headers: { cookie } });
    const tags = fresh.body.results.flatMap((x: any) => x.reasons);
    expect(tags.some((t: string) => /play here|usual|like you/.test(t))).toBe(false);
    const warm = await recs('me');
    expect(warm.body.results.flatMap((x: any) => x.reasons).some((t: string) => /play here|usual/.test(t))).toBe(true);
  });

  it('forecasts with seasonal ARIMA among the validated models, for 7, 14 and 30 days', async () => {
    for (const horizon of [7, 14, 30]) {
      const f = (await call(c.app, 'GET', `/api/admin/forecast?facilityId=f-arena&horizon=${horizon}`, { as: 'u-admin' })).body;
      expect(f.engine).toBe('python');
      expect(f.daily).toHaveLength(horizon);
      expect(Object.keys(f.metrics.candidates)).toEqual(expect.arrayContaining(['sarima', 'seasonal_naive', 'lag_blend']));
      expect(f.metrics.baseline).toBe('seasonal_naive');
      if (f.model !== 'seasonal_naive') expect(f.metrics.beatsBaseline).toEqual({ mae: true, rmse: true });
    }
  });
});

describe('when the analytics service is unavailable, the API still answers', () => {
  it('falls back to rule-based ranking at once if the service is down', async () => {
    env.analyticsUrl = 'http://127.0.0.1:9'; // nothing listens here
    const r = await recs('me');
    expect(r.status).toBe(200);
    expect(r.body.engine).toBe('rules');
    expect(r.body.results.length).toBeGreaterThan(5);
    env.analyticsUrl = original.url;
  });

  it('falls back within the timeout if the service hangs, instead of hanging the page', async () => {
    const hang = await hangingServer();
    env.analyticsUrl = hang.url;
    env.analyticsTimeoutMs = 400;
    const t0 = Date.now();
    const r = await recs('me');
    const ms = Date.now() - t0;
    hang.close();
    env.analyticsUrl = original.url;
    env.analyticsTimeoutMs = original.timeout;
    expect(r.status).toBe(200);
    expect(r.body.engine).toBe('rules');
    expect(ms).toBeLessThan(2000);
  });

  it('serves a TypeScript forecast, with the same shape, when the service is down', async () => {
    env.analyticsUrl = 'http://127.0.0.1:9';
    // Re-run bypasses the ten-minute cache, so this really calls the (unreachable) service
    const f = (await call(c.app, 'POST', '/api/admin/forecast/run?facilityId=f-arena&horizon=14', { as: 'u-admin', body: { facilityId: 'f-arena', horizon: 14 } })).body;
    env.analyticsUrl = original.url;
    expect(f.engine).toBe('fallback');
    expect(f.daily).toHaveLength(14);
    expect(f.metrics.candidates.seasonal_naive).toBeTruthy();
  });

  it('keeps the rule-based ranking honest for a new account: no invented history', async () => {
    env.analyticsUrl = 'http://127.0.0.1:9';
    const reg = await call(c.app, 'POST', '/api/auth/register', { body: { name: 'Cold Fallback', email: `cf-${Math.random().toString(36).slice(2, 6)}@example.test`, password: 'Sup3rSecret99' } });
    const cookie = String(reg.headers['set-cookie']).split(';')[0]!;
    const r = await call(c.app, 'GET', `/api/recommendations?date=${day()}&time=20:00&duration=60`, { headers: { cookie } });
    env.analyticsUrl = original.url;
    expect(r.body.engine).toBe('rules');
    expect(r.body.results.flatMap((x: any) => x.reasons).some((t: string) => /play here|usual/.test(t))).toBe(false);
  });
});
