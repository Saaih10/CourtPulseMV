import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { call, fresh, freeSlot } from './helpers';
import { ACTIVE, S, ME } from '../state';
import { createBooking } from '../bookings';
import { redistribute, priority } from '../waitlist';
import { COURTS } from '../catalog';

/**
 * Evidence for the evaluation plan: concurrency (target: 0 double bookings) and API latency (p50/p95/p99).
 * Run `pnpm evidence` to execute only this file. Set EVIDENCE_WRITE=1 to also write docs/evidence/RESULTS.md.
 *
 * What this does and does not show: the backend runs in the same JavaScript thread as the test, so a burst is
 * resolved one request at a time by the overlap check. It proves the booking rules hold under a burst of 50 requests
 * from 50 different players; it is not a multi-process or database load test.
 */
const log: string[] = [];
const note = (s: string) => log.push(s);

const activeOverlaps = (courtId: string) => {
  const list = S.bookings.filter((b) => b.courtId === courtId && ACTIVE.has(b.status)).sort((a, b) => a.start - b.start);
  let n = 0;
  for (let i = 1; i < list.length; i++) if (list[i]!.start < list[i - 1]!.end) n++;
  return n;
};

describe('concurrency: no double bookings', () => {
  it('50 players race for one slot through the booking engine: exactly 1 wins, 49 are refused, 0 overlaps', async () => {
    await fresh('player');
    const { slot } = await freeSlot('c-arena-1', 5);
    const start = Date.parse(slot.start);
    const before = S.audit.filter((a) => a.event === 'CONFLICT_BLOCKED').length;
    const results = await Promise.allSettled(
      Array.from({ length: 50 }, (_, i) => Promise.resolve().then(() => createBooking({ userId: `racer-${i}`, actor: { type: 'user', name: `Racer ${i}` }, courtId: 'c-arena-1', start, durationMinutes: 60, source: 'DIRECT' }))),
    );
    const won = results.filter((r) => r.status === 'fulfilled').length;
    const refused = results.filter((r) => r.status === 'rejected' && (r.reason as { code?: string }).code === 'SLOT_CONFLICT').length;
    const blocked = S.audit.filter((a) => a.event === 'CONFLICT_BLOCKED').length - before;
    note(`| 50 players, one slot (engine) | ${won} booked | ${refused} refused (SLOT_CONFLICT) | ${activeOverlaps('c-arena-1')} overlapping pairs | ${blocked} blocked events audited |`);
    expect(won).toBe(1);
    expect(refused).toBe(49);
    expect(activeOverlaps('c-arena-1')).toBe(0);
    expect(blocked).toBe(49);
  });

  it('50 simultaneous HTTP-style requests for one slot: 1 x 201, 49 x 409', async () => {
    await fresh('player');
    const { slot } = await freeSlot('c-arena-2', 6);
    const reqs = Array.from({ length: 50 }, () => call('POST', '/api/bookings', { courtId: 'c-arena-2', start: slot.start, durationMinutes: 60 }));
    const res = await Promise.all(reqs);
    const created = res.filter((r) => r.status === 201).length;
    const conflicts = res.filter((r) => r.status === 409).length;
    note(`| 50 API requests, one slot | ${created} x 201 | ${conflicts} x 409 | ${activeOverlaps('c-arena-2')} overlapping pairs | n/a |`);
    expect(created).toBe(1);
    expect(conflicts).toBe(49);
    expect(activeOverlaps('c-arena-2')).toBe(0);
  });

  it('overlapping slots of different lengths are refused as well (60 min vs 90 min)', async () => {
    await fresh('player');
    const { slot } = await freeSlot('c-arena-3', 4);
    const start = Date.parse(slot.start);
    createBooking({ userId: 'a', actor: { type: 'user', name: 'A' }, courtId: 'c-arena-3', start, durationMinutes: 60, source: 'DIRECT' });
    const second = await call('POST', '/api/bookings', { courtId: 'c-arena-3', start: new Date(start).toISOString(), durationMinutes: 90 });
    expect(second.status).toBe(409);
    expect(activeOverlaps('c-arena-3')).toBe(0);
  });

  it('a cancelled slot goes to exactly one waitlisted player, even with 20 waiting', async () => {
    await fresh('player');
    const { slot } = await freeSlot('c-arena-1', 7);
    const start = Date.parse(slot.start);
    const holder = createBooking({ userId: 'holder', actor: { type: 'user', name: 'Holder' }, courtId: 'c-arena-1', start, durationMinutes: 60, source: 'DIRECT' });
    // 20 waiting entries with different histories, all wanting this exact slot
    for (let i = 0; i < 20; i++) {
      const joinedAt = Date.now() - i * 3_600_000;
      S.entries.push({ id: `w${i}`, courtId: 'c-arena-1', userId: `waiter-${i}`, start, end: start + 3_600_000, flex: 0, anyCourt: false, maxPrice: null, status: 'WAITING', joinedAt, ...priority({ joinedAt }, { completed: 10 + i, noShows: i % 4 }, 0.3) });
    }
    holder.status = 'CANCELLED';
    redistribute('c-arena-1', start, start + 3_600_000, 'CANCELLED');
    const held = S.bookings.filter((b) => b.courtId === 'c-arena-1' && b.start === start && b.status === 'HELD');
    const offered = S.entries.filter((e) => e.courtId === 'c-arena-1' && e.start === start && e.status === 'OFFERED');
    const waiting = S.entries.filter((e) => e.courtId === 'c-arena-1' && e.start === start && e.status === 'WAITING');
    note(`| cancel with 20 waiting | ${held.length} hold created, ${offered.length} offered | ${waiting.length} still waiting | ${activeOverlaps('c-arena-1')} overlapping pairs | n/a |`);
    expect(held).toHaveLength(1);
    expect(offered).toHaveLength(1);
    expect(waiting).toHaveLength(19);
    // The winner is the highest score
    const top = [...S.entries.filter((e) => e.courtId === 'c-arena-1' && e.start === start)].sort((a, b) => b.score - a.score)[0]!;
    expect(offered[0]!.id).toBe(top.id);
    expect(activeOverlaps('c-arena-1')).toBe(0);
  });
});

describe('performance: API latency', () => {
  const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.ceil((p / 100) * xs.length) - 1)]!;
  const N = 300;

  it(`measures ${N} calls per endpoint`, async () => {
    await fresh('player');
    const { slot } = await freeSlot('c-arena-1', 8);
    const d = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const cases: [string, string, string, Record<string, unknown>?][] = [
      ['GET /api/courts', 'GET', `/api/courts?date=${d}`],
      ['GET /api/courts/:id/availability', 'GET', `/api/courts/c-arena-1/availability?date=${d}&duration=60`],
      ['GET /api/recommendations', 'GET', `/api/recommendations?date=${d}&time=20:00&duration=60`],
      ['GET /api/bookings', 'GET', '/api/bookings'],
      ['POST /api/bookings (conflict path)', 'POST', '/api/bookings', { courtId: 'c-arena-1', start: slot.start, durationMinutes: 60 }],
    ];
    // book once so the POST case exercises the refusal path repeatedly
    await call('POST', '/api/bookings', { courtId: 'c-arena-1', start: slot.start, durationMinutes: 60 });
    note('');
    note('| Endpoint | p50 ms | p95 ms | p99 ms | max ms |');
    note('| --- | --- | --- | --- | --- |');
    for (const [name, m, url, body] of cases) {
      const t: number[] = [];
      for (let i = 0; i < N; i++) {
        const a = performance.now();
        await call(m, url, body ?? {});
        t.push(performance.now() - a);
      }
      note(`| ${name} | ${pct(t, 50).toFixed(2)} | ${pct(t, 95).toFixed(2)} | ${pct(t, 99).toFixed(2)} | ${Math.max(...t).toFixed(2)} |`);
      // Generous ceiling: alone this is about 3 ms, but other test files run in parallel and can cause one-off spikes.
      expect(pct(t, 99), name).toBeLessThan(250);
    }
    await call('POST', '/api/auth/logout');
    await call('POST', '/api/auth/login', { email: 'admin@courtpulse.mv' });
    const admin: [string, string][] = [['GET /api/admin/kpis', '/api/admin/kpis'], ['GET /api/admin/heatmap', '/api/admin/heatmap?weeks=8'], ['GET /api/admin/forecast', '/api/admin/forecast?horizon=14'], ['GET /api/admin/bookings.csv', '/api/admin/bookings.csv']];
    for (const [name, url] of admin) {
      const t: number[] = [];
      for (let i = 0; i < 100; i++) {
        const a = performance.now();
        await call('GET', url);
        t.push(performance.now() - a);
      }
      note(`| ${name} (100 calls) | ${pct(t, 50).toFixed(2)} | ${pct(t, 95).toFixed(2)} | ${pct(t, 99).toFixed(2)} | ${Math.max(...t).toFixed(2)} |`);
      expect(pct(t, 99), name).toBeLessThan(500);
    }
    note('');
    note(`Sample data under test: ${COURTS.length} courts, ${S.bookings.length} bookings, ${S.audit.length} audit entries in memory.`);
  }, 120_000);

  it('keeps availability fresh: a booking shows up in the very next availability call', async () => {
    await fresh('player');
    const { slot, date } = await freeSlot('c-arena-4', 5);
    const a0 = performance.now();
    await call('POST', '/api/bookings', { courtId: 'c-arena-4', start: slot.start, durationMinutes: 60 });
    const after = (await call('GET', `/api/courts/c-arena-4/availability?date=${date}&duration=60`)).data.slots.find((s: { start: string }) => s.start === slot.start);
    const ms = performance.now() - a0;
    note('');
    note(`Propagation: booked slot reads back as ${after.state} on the next availability call, ${ms.toFixed(1)} ms after the request started.`);
    expect(after.state).not.toBe('AVAILABLE');
  });

  it('runs against the whole sample catalogue', () => {
    expect(COURTS.length).toBeGreaterThanOrEqual(20);
    expect(ME.id).toBeTruthy();
  });
});

afterAll(() => {
  const body = ['| Scenario | Result | Refused | Overlaps | Audit |', '| --- | --- | --- | --- | --- |', ...log].join('\n');
  // eslint-disable-next-line no-console
  console.log(`\n${body}\n`);
  if (!process.env.EVIDENCE_WRITE) return;
  const dir = path.resolve(process.cwd(), '..', '..', 'docs', 'evidence');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'RESULTS.md'), `# Test evidence\n\nGenerated ${new Date().toISOString()} by \`pnpm evidence\` (Node ${process.version}).\n\nThe backend runs in-process, so these timings measure the booking rules and data structures, not a network or a database. See the notes in \`apps/web/lib/demo/__tests__/evidence.test.ts\`.\n\n${body}\n`);
});
