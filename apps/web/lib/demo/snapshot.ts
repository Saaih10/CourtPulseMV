/* eslint-disable @typescript-eslint/no-explicit-any */
import { FAC, COURTS, PLAYERS, setCatalog } from './catalog';
import { ACCOUNTS, BASE_ACCOUNTS, ME, S, index } from './state';
import { localDate } from './core';

/**
 * Saving and restoring the whole demo state, so a reload does not throw away accounts, bookings and preferences.
 * This file is pure data in, data out. The browser storage lives in persist.ts, so tests can run this without a browser.
 */
export interface Snapshot {
  v: 1;
  savedAt: number;
  bookings: unknown[];
  entries: unknown[];
  audit: unknown[];
  rules: unknown[];
  pricing: unknown[];
  notices: unknown[];
  done: string[];
  scans: string[];
  prefs: [string, unknown][];
  creds: [string, { salt: string; hash: string }][];
  loginFails: [string, { n: number; until: number }][];
  stats: [string, { completed: number; noShows: number }][];
  seq: number;
  session: string | null;
  accounts: Record<string, { id: string; role: string; name: string; region: any }>;
  me: typeof ME;
  fac: unknown[];
  courts: unknown[];
  players: unknown[];
}

/** A snapshot is only reused on the same local day and within this many hours: the sample data is built around "now". */
export const MAX_AGE_HOURS = 12;

export function exportState(now = Date.now()): Snapshot {
  const accounts: Snapshot['accounts'] = {};
  for (const [email, a] of Object.entries(ACCOUNTS)) if (!BASE_ACCOUNTS.has(email)) accounts[email] = a;
  return {
    v: 1,
    savedAt: now,
    bookings: S.bookings,
    entries: S.entries,
    audit: S.audit,
    rules: S.rules,
    pricing: S.pricing,
    notices: S.notices,
    done: [...S.done],
    scans: [...S.scans],
    prefs: [...S.prefs],
    creds: [...S.creds],
    loginFails: [...S.loginFails],
    stats: [...S.stats],
    seq: S.seq,
    session: S.session,
    accounts,
    me: { ...ME },
    fac: FAC,
    courts: COURTS,
    players: PLAYERS,
  };
}

/** True when a saved snapshot is recent enough to use instead of fresh sample data. */
export function isUsable(s: Snapshot | null | undefined, now = Date.now()): s is Snapshot {
  return !!s && s.v === 1 && now - s.savedAt < MAX_AGE_HOURS * 3_600_000 && localDate(s.savedAt) === localDate(now);
}

export function importState(s: Snapshot) {
  S.bookings = s.bookings as any[];
  S.byKey = new Map();
  for (const b of S.bookings) index(b);
  S.entries = s.entries as any[];
  S.audit = s.audit as any[];
  S.rules = s.rules as any[];
  S.pricing = s.pricing as any[];
  S.notices = s.notices as any[];
  S.done = new Set(s.done);
  S.scans = new Set(s.scans);
  S.prefs = new Map(s.prefs as any);
  S.creds = new Map(s.creds);
  S.loginFails = new Map(s.loginFails);
  S.stats = new Map(s.stats);
  S.seq = s.seq;
  S.session = s.session;
  S.idem = new Map();
  S.locks = new Map();
  for (const email of Object.keys(ACCOUNTS)) if (!BASE_ACCOUNTS.has(email)) delete ACCOUNTS[email];
  Object.assign(ACCOUNTS, s.accounts);
  Object.assign(ME, s.me);
  setCatalog(s.fac as any[], s.courts as any[]);
  PLAYERS.length = 0;
  PLAYERS.push(...(s.players as any[]));
}
