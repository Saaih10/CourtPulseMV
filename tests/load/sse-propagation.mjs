// Measures how long a booking takes to reach an open browser as a live availability event (target in the proposal: < 1.5 s).
//   node tests/load/sse-propagation.mjs            (API on http://127.0.0.1:4000)
const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:4000';
const RUNS = Number(process.env.RUNS ?? 20);

const post = (path, body, cookie) =>
  fetch(`${BASE}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });

const tag = Math.random().toString(36).slice(2, 8);
const reg = await post('/api/auth/register', { name: 'Latency Tester', email: `lat-${tag}@example.test`, password: 'Latency-test-2026' });
if (reg.status !== 201) throw new Error(`register failed: ${reg.status}`);
const cookie = reg.headers.get('set-cookie').split(';')[0];

// One open stream, like a browser tab watching availability.
const res = await fetch(`${BASE}/api/stream/availability`, { headers: { accept: 'text/event-stream' } });
const reader = res.body.getReader();
const dec = new TextDecoder();
let buf = '';
const waiting = new Map(); // courtId|start -> resolve(receivedAt)
(async () => {
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      if (!block.includes('event: availability')) continue;
      const data = JSON.parse(block.split('\n').find((l) => l.startsWith('data: ')).slice(6));
      const key = `${data.courtId}|${data.start}`;
      if (data.change === 'BOOKED' && waiting.has(key)) waiting.get(key)(performance.now());
    }
  }
})();

const date = new Date(Date.now() + 3 * 86400000 + 5 * 3600000).toISOString().slice(0, 10);
const courts = ['c-arena-1', 'c-arena-2', 'c-arena-3', 'c-arena-4'];
const times = [];
for (let run = 0; run < RUNS; run++) {
  const courtId = courts[run % courts.length];
  const a = await (await fetch(`${BASE}/api/courts/${courtId}/availability?date=${date}&duration=60`)).json();
  const slot = a.slots.filter((s) => s.state === 'AVAILABLE')[Math.floor(run / courts.length)];
  if (!slot) break;
  const key = `${courtId}|${slot.start}`;
  const seen = new Promise((resolve) => waiting.set(key, resolve));
  const t0 = performance.now();
  const r = await post('/api/bookings', { courtId, start: slot.start, durationMinutes: 60 }, cookie);
  if (r.status !== 201) throw new Error(`booking failed: ${r.status} ${await r.text()}`);
  const t1 = await Promise.race([seen, new Promise((_, rej) => setTimeout(() => rej(new Error('no event within 5 s')), 5000))]);
  times.push(t1 - t0);
  // Cancel it so the player stays under the 6-booking cap and the slot is free again for the next run.
  const made = await r.json();
  await post(`/api/bookings/${made.booking?.id ?? made.id}/cancel`, {}, cookie);
}
await reader.cancel();
times.sort((x, y) => x - y);
const p = (q) => times[Math.min(times.length - 1, Math.ceil(q * times.length) - 1)];
console.log(JSON.stringify({ runs: times.length, p50_ms: +p(0.5).toFixed(1), p95_ms: +p(0.95).toFixed(1), max_ms: +times[times.length - 1].toFixed(1), target_ms: 1500, pass: p(0.95) < 1500 }, null, 2));
process.exit(p(0.95) < 1500 ? 0 : 1);
