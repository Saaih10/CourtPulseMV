import { env } from '../env.js';
import { J, addDays, iso } from '../time.js';

/**
 * Occupancy forecast. The Python analytics service is the main path (seasonal ARIMA alongside two baselines, with rolling
 * validation). If it is slow or down, this TypeScript version answers instead, with the same response shape, so the admin
 * hub never shows an empty forecast: `cached`/`engine` tell which one produced it.
 */
export async function forecast(series: { date: string; v: number }[], horizon: number): Promise<J> {
  const today = new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 10);
  try {
    const res = await fetch(`${env.analyticsUrl}/forecast`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ series, horizon, today }),
      signal: AbortSignal.timeout(Math.max(env.analyticsTimeoutMs, 4000)),
    });
    if (!res.ok) throw new Error(`analytics ${res.status}`);
    const body = (await res.json()) as J;
    if (!Array.isArray(body.daily) || !body.metrics) throw new Error('unexpected shape');
    return { ...body, engine: 'python', createdAt: iso(Date.now()), cached: false };
  } catch {
    return { ...runForecast(series.map((x) => x.v), series.slice(-28).map((x) => x.date), horizon, today), engine: 'fallback' };
  }
}

/** Pure part: backtest two models over 4 rolling folds of 7 days, keep the better one (lowest MAE), forecast ahead. */
export function runForecast(s: number[], histDates: string[], horizon: number, today: string) {
  const naive = (hist: number[], h: number) => Array.from({ length: h }, (_, i) => hist[hist.length - 7 + (i % 7)]!);
  const blend = (hist: number[], h: number) => {
    const out: number[] = [];
    const H = [...hist];
    for (let i = 0; i < h; i++) {
      const n = H.length;
      const y = 0.55 * H[n - 7]! + 0.25 * H[n - 14]! + 0.2 * (H.slice(-7).reduce((a, b) => a + b, 0) / 7);
      out.push(y);
      H.push(y);
    }
    return out;
  };
  const models: Record<string, (h: number[], n: number) => number[]> = { lag_blend: blend, seasonal_naive: naive };
  const bt: Record<string, { mae: number; rmse: number; mape: number; steps: number[][]; preds: number[] }> = {};
  for (const [name, fn] of Object.entries(models)) {
    const errs: number[] = [];
    const steps: number[][] = Array.from({ length: 7 }, () => []);
    const preds: number[] = [];
    let apes = 0;
    let na = 0;
    for (let k = 4; k >= 1; k--) {
      const cut = s.length - k * 7;
      fn(s.slice(0, cut), 7).forEach((y, i) => {
        preds.push(y);
        const a = s[cut + i]!;
        errs.push(y - a);
        steps[i]!.push(y - a);
        if (a > 1) {
          apes += Math.abs(y - a) / a;
          na++;
        }
      });
    }
    bt[name] = { mae: errs.reduce((a, e) => a + Math.abs(e), 0) / errs.length, rmse: Math.sqrt(errs.reduce((a, e) => a + e * e, 0) / errs.length), mape: na ? (apes / na) * 100 : 0, steps, preds };
  }
  const best = Object.entries(bt).sort((a, b) => a[1].mae - b[1].mae)[0]![0];
  const yhat = models[best]!(s, horizon);
  const sd = bt[best]!.steps.map((e) => Math.sqrt(e.reduce((a, x) => a + x * x, 0) / e.length));
  const r = (n: number) => Math.round(Math.max(0, Math.min(100, n)) * 100) / 100;
  const daily = yhat.map((y, i) => {
    const w = 1.2816 * sd[Math.min(i, 6)]! * Math.sqrt(1 + Math.max(0, i - 6) / 7);
    return { date: addDays(today, i), yhat: r(y), lo: r(y - w), hi: r(y + w) };
  });
  const pack = (b: { mae: number; rmse: number; mape: number }) => ({ mae: Math.round(b.mae * 1000) / 1000, rmse: Math.round(b.rmse * 1000) / 1000, mape: Math.round(b.mape * 100) / 100 });
  const hist = histDates.map((date, i) => ({ date, v: s[s.length - histDates.length + i]! }));
  const r1 = (n: number) => Math.round(Math.max(0, Math.min(100, n)) * 10) / 10;
  return {
    model: best,
    metrics: { ...pack(bt[best]!), validation: 'rolling-origin, 4 folds × 7 days', candidates: Object.fromEntries(Object.entries(bt).map(([k, v]) => [k, pack(v)])) },
    daily,
    slots: [],
    backtest: { folds: 4, foldDays: 7, dates: hist.map((x) => x.date), actual: s.slice(-28).map(r1), predictions: Object.fromEntries(Object.entries(bt).map(([k, v]) => [k, v.preds.map(r1)])) },
    history: hist.map((x) => ({ date: x.date, actual: Math.round(x.v * 100) / 100 })),
    createdAt: iso(Date.now()),
    cached: false,
  };
}
