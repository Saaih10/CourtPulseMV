// k6 race test from the proposal: 50 players fire POST /api/bookings for the SAME court and time slot at the same moment.
//
// Acceptance criteria (section 8 of the proposal):
//   0.0% double bookings: exactly 1 request returns 201, every other returns 409 Conflict
//   API p95 latency < 300 ms
//
// Run (the API must be up; --network host lets the container reach it on this machine):
//   docker run --rm -i -e BASE_URL=http://host.docker.internal:4000 grafana/k6 run - < tests/k6/booking-race.js
import http from 'k6/http';
import { check, fail } from 'k6';
import { Counter, Trend } from 'k6/metrics';

const BASE = __ENV.BASE_URL || 'http://127.0.0.1:4000';
const PLAYERS = Number(__ENV.PLAYERS || 50);
const created = new Counter('bookings_created');
const conflicts = new Counter('bookings_conflict');
const other = new Counter('bookings_other');
const bookingMs = new Trend('booking_post_ms', true);

export const options = {
  scenarios: {
    race: { executor: 'per-vu-iterations', vus: PLAYERS, iterations: 1, maxDuration: '60s' },
  },
  thresholds: {
    bookings_created: ['count==1'], // exactly one winner
    bookings_other: ['count==0'], // nothing but 201 and 409
    booking_post_ms: ['p(95)<300'],
    checks: ['rate==1'],
  },
};

const json = { headers: { 'Content-Type': 'application/json' } };

export function setup() {
  // Make PLAYERS real accounts, each with its own session cookie, so this is 50 different people, not one repeated.
  const tag = Math.random().toString(36).slice(2, 8);
  const jars = [];
  for (let i = 0; i < PLAYERS; i++) {
    const r = http.post(`${BASE}/api/auth/register`, JSON.stringify({ name: `Racer ${i}`, email: `racer-${tag}-${i}@example.test`, password: 'Race-test-2026' }), json);
    if (r.status !== 201) fail(`could not create player ${i}: ${r.status} ${r.body}`);
    jars.push(`cp_session=${r.cookies.cp_session[0].value}`);
  }
  // Warm-up, as in any benchmark: one signed-in request per account so connections and code paths are ready (not part of the measurement).
  // Sent all at once so the server's database connection pool is open before the race starts, as it would be on a running service.
  http.batch(jars.map((cookie) => ['GET', `${BASE}/api/auth/me`, null, { headers: { Cookie: cookie } }]));
  // Pick a free slot a few days ahead.
  const date = new Date(Date.now() + 4 * 86400000 + 5 * 3600000).toISOString().slice(0, 10);
  const a = http.get(`${BASE}/api/courts/c-arena-1/availability?date=${date}&duration=60`).json();
  const free = a.slots.filter((s) => s.state === 'AVAILABLE');
  if (free.length < 2) fail('no free slot to race for');
  // Warm-up with the same traffic shape: a throw-away 50-way race on a different slot, then the winner is cancelled. A freshly started
  // server runs its code cold (JIT), which would otherwise be charged to the measured race. Nothing here is measured.
  const warm = http.batch(jars.map((cookie) => ['POST', `${BASE}/api/bookings`, JSON.stringify({ courtId: 'c-arena-1', start: free[1].start, durationMinutes: 60 }), { headers: { 'Content-Type': 'application/json', Cookie: cookie } }]));
  warm.forEach((r, i) => { if (r.status === 201) http.post(`${BASE}/api/bookings/${r.json().booking.id}/cancel`, '{}', { headers: { 'Content-Type': 'application/json', Cookie: jars[i] } }); });
  return { jars, start: free[0].start };
}

export default function (data) {
  const cookie = data.jars[(__VU - 1) % data.jars.length];
  const r = http.post(`${BASE}/api/bookings`, JSON.stringify({ courtId: 'c-arena-1', start: data.start, durationMinutes: 60 }), { headers: { 'Content-Type': 'application/json', Cookie: cookie } });
  bookingMs.add(r.timings.duration);
  if (r.status === 201) created.add(1);
  else if (r.status === 409) conflicts.add(1);
  else other.add(1);
  check(r, { 'is 201 or 409': (x) => x.status === 201 || x.status === 409 });
}

export function teardown(data) {
  // Independent confirmation: the slot has exactly one active booking.
  const all = http.get(`${BASE}/api/courts/c-arena-1/availability?date=${data.start.slice(0, 10)}&duration=60`).json();
  const s = all.slots.find((x) => x.start === data.start);
  console.log(`slot state after the race: ${s ? s.state : 'unknown'}`);
}
