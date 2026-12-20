import { describe, expect, it } from 'vitest';
import { mmss, secondsLeft, untilClock } from './clock';

describe('hold clock', () => {
  const exp = Date.parse('2026-12-20T09:35:20Z'); // 14:35:20 in Maldives (UTC+5)
  it('derives remaining time and the until-time from the same timestamp', () => {
    const t0 = exp - 15 * 60_000;
    expect(mmss(secondsLeft(exp, t0))).toBe('15:00');
    expect(untilClock(exp)).toBe('14:36'); // rounded up, never earlier than the countdown reaches zero
    expect(mmss(secondsLeft(exp, exp - 1))).toBe('00:01');
    expect(mmss(secondsLeft(exp, exp))).toBe('00:00');
    expect(mmss(secondsLeft(exp, exp + 5000))).toBe('00:00');
  });
  it('the until-time is never before the moment the countdown hits zero', () => {
    for (let off = 0; off < 120; off += 7) {
      const e = Date.parse('2026-12-20T09:00:00Z') + off * 1000;
      const [h, m] = untilClock(e).split(':').map(Number) as [number, number];
      const endMin = h * 60 + m;
      const expMin = (Math.floor(e / 60000) % 1440) + 5 * 60; // Maldives minutes of day
      expect(endMin % 1440).toBeGreaterThanOrEqual(expMin % 1440);
    }
  });
});
