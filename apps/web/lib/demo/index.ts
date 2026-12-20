/**
 * The CourtPulse MV demo backend, running in the browser. It intercepts
 * fetch('/api/…') and EventSource and answers with pre-seeded sample data for
 * Malé and Hulhumalé, so the whole app runs with no server.
 *
 * Kept faithful to the server rules: half-open slots, overlap → 409, waitlist
 * priority score, 15-minute holds with cascade, signed short-lived QR tokens
 * with replay protection, advisory pricing, hash-chained audit log.
 *
 * Layout: core (time, hashing) → catalog (courts) → state → events/views →
 * waitlist, analytics, forecast, pricing, qr → routes → this file (install).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { J } from './core';
import { ACCOUNTS, S } from './state';
import { REGIONS, resetCatalog } from './catalog';
import { DemoEventSource } from './events';
import { facilityCourts } from './analytics';
import { generate } from './seed';
import { generatePricing } from './pricing';
import { handle } from './routes';
export { demoProgress } from './state';
import { HttpErr } from './state';

// ---------------------------------------------------------------- install
function seed() {
  resetCatalog();
  S.bookings = [];
  S.byKey = new Map();
  S.entries = [];
  S.audit = [];
  S.rules = [];
  S.scans = new Set();
  S.idem = new Map();
  S.locks = new Map();
  S.notices = [];
  S.done = new Set();
  S.lastKpiFacility = null;
  generate();
  S.pricing = generatePricing([...facilityCourts(null, 'f-arena'), ...facilityCourts(null, 'f-maafannu')]);
}
/** Put the sample data back as it was at load, keeping whoever is signed in. */
export function resetDemo() {
  seed();
  try {
    window.dispatchEvent(new CustomEvent('cp-demo', { detail: 'reset' }));
  } catch {}
}

let installed = false;
export function installDemo() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  seed();
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    // Only same-document API paths; the preview frame may have an opaque origin.
    if (!/^(\/|\.\/)?api\//.test(raw) && !raw.startsWith(`${window.location.origin}/api/`)) return realFetch(input, init);
    const url = new URL(raw.replace(/^(\.\/)?(?=api\/)/, '/'), 'http://preview.local');
    const method = (init?.method ?? 'GET').toUpperCase();
    let body: J = {};
    try {
      body = init?.body ? JSON.parse(String(init.body)) : {};
    } catch {
      body = {};
    }
    await new Promise((r) => setTimeout(r, 80 + Math.random() * 140));
    const idemKey = new Headers(init?.headers).get('idempotency-key') ?? undefined;
    try {
      const [status, data, replay] = await handle(method, url, body, idemKey);
      return new Response(typeof data === 'string' ? data : JSON.stringify(data), { status, headers: { 'content-type': typeof data !== 'string' ? 'application/json' : url.pathname.endsWith('.csv') ? 'text/csv' : 'text/calendar', ...(replay ? { 'idempotent-replay': 'true' } : {}) } });
    } catch (err) {
      const e = err instanceof HttpErr ? err : new HttpErr(500, 'INTERNAL', String((err as Error)?.message ?? err));
      return new Response(JSON.stringify({ error: { code: e.code, message: e.message } }), { status: e.status, headers: { 'content-type': 'application/json' } });
    }
  };
  (window as unknown as { EventSource: unknown }).EventSource = DemoEventSource;
}

export const DEMO_ACCOUNTS = Object.entries(ACCOUNTS).map(([email, a]) => ({ email, name: a.name, role: a.role as 'USER' | 'ADMIN' | 'SUPER_ADMIN', region: a.region ? REGIONS[a.region].label : null }));
export const demoSession = () => S.session;
