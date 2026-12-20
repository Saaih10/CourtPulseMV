/* eslint-disable @typescript-eslint/no-explicit-any */
import { addDays, iso, localDate } from './core';
import type { Court } from './catalog';
import { dailySeries } from './analytics';

/** Daily occupancy forecast for a set of courts. */
export function forecast(courts: Court[], horizon: number) {
  const s = dailySeries(courts, 56);
  return runForecast(s.map((x) => x.v), s.slice(-28).map((x) => x.date), horizon, localDate(Date.now()));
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
      const p = fn(s.slice(0, cut), 7);
      p.forEach((y, i) => {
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
    bt[name] = { mae: errs.reduce((a, e) => a + Math.abs(e), 0) / errs.length, rmse: Math.sqrt(errs.reduce((a, e) => a + e * e, 0) / errs.length), mape: (apes / na) * 100, steps, preds };
  }
  const best = Object.entries(bt).sort((a, b) => a[1].mae - b[1].mae)[0]![0];
  const yhat = models[best]!(s, horizon);
  const sd = bt[best]!.steps.map((e) => Math.sqrt(e.reduce((a, x) => a + x * x, 0) / e.length));
  const daily = yhat.map((y, i) => {
    const w = 1.2816 * sd[Math.min(i, 6)]! * Math.sqrt(1 + Math.max(0, i - 6) / 7);
    const r = (n: number) => Math.round(Math.max(0, Math.min(100, n)) * 100) / 100;
    return { date: addDays(today, i), yhat: r(y), lo: r(y - w), hi: r(y + w) };
  });
  const pack = (b: { mae: number; rmse: number; mape: number }) => ({ mae: Math.round(b.mae * 1000) / 1000, rmse: Math.round(b.rmse * 1000) / 1000, mape: Math.round(b.mape * 100) / 100 });
  const hist = histDates.map((date, i) => ({ date, v: s[s.length - histDates.length + i]! }));
  const r2 = (n: number) => Math.round(Math.max(0, Math.min(100, n)) * 10) / 10;
  const backtest = {
    folds: 4,
    foldDays: 7,
    dates: hist.map((x) => x.date),
    actual: s.slice(-28).map(r2),
    predictions: Object.fromEntries(Object.entries(bt).map(([k, v]) => [k, v.preds.map(r2)])),
  };
  return {
    model: best,
    metrics: { ...pack(bt[best]!), validation: 'rolling-origin, 4 folds × 7 days', candidates: Object.fromEntries(Object.entries(bt).map(([k, v]) => [k, pack(v)])) },
    daily,
    slots: [],
    backtest,
    history: hist.map((x) => ({ date: x.date, actual: Math.round(x.v * 100) / 100 })),
    createdAt: iso(Date.now()),
    cached: false,
  };
}
