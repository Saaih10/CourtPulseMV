import { describe, expect, it } from 'vitest';
import { sha256, localDate, localToUtc, dowOf, HOUR } from '../core';
import { FRI_FROM, FRI_TO, COURTS } from '../catalog';
import { priority } from '../waitlist';
import { suggestRate } from '../pricing';
import { runForecast } from '../forecast';
import { templates } from '../views';

describe('sha256', () => {
  it('matches the published test vectors', () => {
    expect(sha256('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
  it('handles multi-block and non-ASCII input', () => {
    expect(sha256('a'.repeat(1000))).toBe('41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3');
    expect(sha256('Malé')).toHaveLength(64);
  });
});

describe('Maldives time', () => {
  it('is UTC+5: 23:30 UTC is already the next local day', () => {
    expect(localDate(Date.parse('2026-12-19T23:30:00Z'))).toBe('2026-12-20');
    expect(localToUtc('2026-12-20', 20 * 60)).toBe(Date.parse('2026-12-20T15:00:00Z'));
  });
  it('knows Friday is day 5 and slots skip the 11:30–13:30 prayer closure', () => {
    expect(dowOf('2026-12-18')).toBe(5);
    const court = COURTS.find((c) => c.id === 'c-arena-1')!;
    const fri = templates(court, '2026-12-18', 60).map((t) => (t.start - localToUtc('2026-12-18', 0)) / 60000);
    expect(fri.some((m) => m + 60 > FRI_FROM && m < FRI_TO)).toBe(false);
    // Slots sit on a fixed hourly grid from 07:00, so 11:00, 12:00 and 13:00 all touch the closure and 14:00 is the first slot after it.
    for (const m of [660, 720, 780]) expect(fri).not.toContain(m);
    expect(fri).toContain(840);
    const sat = templates(court, '2026-12-19', 60).map((t) => (t.start - localToUtc('2026-12-19', 0)) / 60000);
    expect(sat).toContain(660);
  });
  it('ninety-minute slots never cross the closure either', () => {
    const turf = COURTS.find((c) => c.sport === 'TURF_FOOTBALL')!;
    for (const t of templates(turf, '2026-12-18', 90)) {
      const m = (t.start - localToUtc('2026-12-18', 0)) / 60000;
      expect(m + 90 <= FRI_FROM || m >= FRI_TO).toBe(true);
    }
  });
});

describe('waitlist priority', () => {
  const now = Date.now();
  it('waiting time is worth up to 40 points, capped at 72 hours', () => {
    expect(priority({ joinedAt: now - 72 * HOUR }, { completed: 0, noShows: 0 }, 0).breakdown.wait).toBe(40);
    expect(priority({ joinedAt: now - 500 * HOUR }, { completed: 0, noShows: 0 }, 0).breakdown.wait).toBe(40);
    expect(priority({ joinedAt: now - 36 * HOUR }, { completed: 0, noShows: 0 }, 0).breakdown.wait).toBe(20);
  });
  it('reliability is (completed+1)/(completed+noShows+2) of 35', () => {
    const r = priority({ joinedAt: now }, { completed: 22, noShows: 0 }, 0).breakdown.reliability;
    expect(r).toBeCloseTo((23 / 24) * 35, 1);
  });
  it('no-shows cost 5 points each, at most 25', () => {
    expect(priority({ joinedAt: now }, { completed: 5, noShows: 2 }, 0).breakdown.noShowPenalty).toBe(10);
    expect(priority({ joinedAt: now }, { completed: 5, noShows: 9 }, 0).breakdown.noShowPenalty).toBe(25);
  });
  it('affinity is worth up to 25 and cannot exceed it', () => {
    expect(priority({ joinedAt: now }, { completed: 0, noShows: 0 }, 5).breakdown.affinity).toBe(25);
  });
  it('a reliable regular outranks a newcomer with no-shows who waited longer', () => {
    const reliable = priority({ joinedAt: now - 10 * HOUR }, { completed: 30, noShows: 0 }, 0.8).score;
    const flaky = priority({ joinedAt: now - 30 * HOUR }, { completed: 4, noShows: 3 }, 0.3).score;
    expect(reliable).toBeGreaterThan(flaky);
  });
});

describe('advisory pricing', () => {
  it('suggests a modest rise for slots that are 85% full or more, never above +20%', () => {
    const s = suggestRate(0.9, 450)!;
    expect(s.suggested).toBeGreaterThan(450);
    expect(s.suggested).toBeLessThanOrEqual(540);
    expect(suggestRate(1, 450)!.suggested).toBeLessThanOrEqual(540);
  });
  it('suggests a cut for slots at or under 35% full, never below -20%', () => {
    const s = suggestRate(0.2, 450)!;
    expect(s.suggested).toBeLessThan(450);
    expect(s.suggested).toBeGreaterThanOrEqual(360);
    expect(s.lift).toBeGreaterThan(0);
  });
  it('stays quiet for healthy demand', () => {
    expect(suggestRate(0.5, 450)).toBeNull();
    expect(suggestRate(0.84, 450)).toBeNull();
    expect(suggestRate(0.36, 450)).toBeNull();
  });
  it('rounds to the nearest MVR 10', () => {
    expect(suggestRate(0.9, 450)!.suggested % 10).toBe(0);
  });
});

describe('forecast', () => {
  const weekly = [30, 35, 40, 38, 70, 85, 60];
  const series = Array.from({ length: 56 }, (_, i) => weekly[i % 7]! + (i % 3));
  const dates = Array.from({ length: 28 }, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`);
  const out = runForecast(series, dates, 14, '2026-12-20');
  it('runs a 4-fold, 7-day rolling-origin backtest for two candidates', () => {
    expect(out.backtest.actual).toHaveLength(28);
    expect(Object.keys(out.backtest.predictions).sort()).toEqual(['lag_blend', 'seasonal_naive']);
    for (const p of Object.values(out.backtest.predictions)) expect(p).toHaveLength(28);
  });
  it('picks the candidate with the lowest MAE', () => {
    const maes = Object.entries(out.metrics.candidates).map(([k, v]) => [k, v.mae] as const);
    const best = maes.sort((a, b) => a[1] - b[1])[0]![0];
    expect(out.model).toBe(best);
  });
  it('is nearly exact on a clean weekly pattern', () => {
    expect(out.metrics.mae).toBeLessThan(3);
  });
  it('forecasts the horizon with ordered 80% intervals inside 0–100', () => {
    expect(out.daily).toHaveLength(14);
    expect(out.daily[0]!.date).toBe('2026-12-20');
    for (const d of out.daily) {
      expect(d.lo).toBeLessThanOrEqual(d.yhat);
      expect(d.yhat).toBeLessThanOrEqual(d.hi);
      expect(d.lo).toBeGreaterThanOrEqual(0);
      expect(d.hi).toBeLessThanOrEqual(100);
    }
  });
});
