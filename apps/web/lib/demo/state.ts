/* eslint-disable @typescript-eslint/no-explicit-any */
import { DAY, J, localDate, sha256 } from './core';
import { FAC, PLAYERS, RegionId, regionOf } from './catalog';

// ---------------------------------------------------------------- state
export interface Booking {
  id: string; ref: string; courtId: string; userId: string; start: number; end: number;
  status: 'HELD' | 'CONFIRMED' | 'CHECKED_IN' | 'CANCELLED' | 'NO_SHOW' | 'EXPIRED';
  source: string; price: number; holdExpiresAt: number | null; checkedInAt: number | null; createdAt: number; entryId?: string; guestName?: string;
}
export interface Entry {
  id: string; courtId: string; userId: string; start: number; end: number; flex: number; anyCourt: boolean; maxPrice: number | null;
  status: string; score: number; breakdown: J; joinedAt: number; offeredAt?: number; offerExpiresAt?: number; offeredBookingId?: string;
}
export interface Audit { id: number; chain: string; at: number; event: string; actorType: string; actorName: string | null; bookingId: string | null; courtId: string | null; payload: J; prev: string | null; hash: string }

// The signed-in demo user. Its id switches with the account, so each role has its own bookings.
export const ME = { id: 'me', name: 'Aisha Rasheed', email: 'player@courtpulse.mv', completed: 22, noShows: 0 };
export const ACCOUNTS: Record<string, { id: string; role: string; name: string; region: RegionId | null }> = {
  'player@courtpulse.mv': { id: 'me', role: 'USER', name: 'Aisha Rasheed', region: null },
  'admin@courtpulse.mv': { id: 'u-admin', role: 'ADMIN', name: 'Ibrahim Naseem', region: 'HULHUMALE' },
  'admin.male@courtpulse.mv': { id: 'u-admin-male', role: 'ADMIN', name: 'Hassan Waheed', region: 'MALE' },
  'super@courtpulse.mv': { id: 'u-super', role: 'SUPER_ADMIN', name: 'Mariyam Shifa', region: null },
};
/** A message the system would send. The demo has no mail or SMS gateway, so these are shown in an outbox, never sent. */
export interface Notice {
  id: string; userId: string; at: number; channel: 'email' | 'sms'; kind: string; to: string; subject: string; body: string;
  status: 'sent' | 'scheduled'; sendAt?: number;
}
export interface Prefs { sport: 'FUTSAL' | 'BADMINTON' | 'TURF_FOOTBALL' | null; window: 'any' | 'morning' | 'afternoon' | 'evening'; maxPrice: number | null }
export const DEFAULT_PREFS: Prefs = { sport: null, window: 'any', maxPrice: null };

/** The accounts that ship with the demo. Anything else in ACCOUNTS was created through Create account. */
export const BASE_ACCOUNTS = new Set(Object.keys(ACCOUNTS));

/** Called after anything changes, so the browser build can save the state. A no-op in tests. */
export const hooks = { changed: () => {} };

/** The facility admin who looks after a region. */
export const regionAdmin = (r: RegionId) => Object.values(ACCOUNTS).find((a) => a.role === 'ADMIN' && a.region === r)?.name ?? null;

export const S = {
  bookings: [] as Booking[],
  byKey: new Map<string, Booking[]>(), // courtId|localDate → bookings starting that day
  entries: [] as Entry[],
  audit: [] as Audit[],
  rules: [] as { id: string; courtId: string; dow: number; start: number; end: number; rate: number; approvedAt: number }[],
  idem: new Map<string, { fp: string; status: number; data: unknown }>(),
  pricing: [] as J[],
  scans: new Set<string>(),
  locks: new Map<string, { userId: string; until: number }>(),
  session: null as string | null,
  notices: [] as Notice[],
  prefs: new Map<string, Prefs>(),
  /** Salted password hashes for accounts created through Create account. The built-in sample accounts have none. */
  creds: new Map<string, { salt: string; hash: string }>(),
  loginFails: new Map<string, { n: number; until: number }>(),
  /** Show-up record for accounts (sample players keep theirs on the PLAYERS list). */
  stats: new Map<string, { completed: number; noShows: number }>(),
  seq: 1,
  done: new Set<string>(),
  lastKpiFacility: null as string | null,
};

// Demo checklist progress: the guide panel listens for these.
export function track(step: string) {
  const role = S.session ? ACCOUNTS[S.session]!.role : 'none';
  const key = `${role}:${step}`;
  if (S.done.has(key)) return;
  S.done.add(key);
  try {
    window.dispatchEvent(new CustomEvent('cp-demo', { detail: step }));
  } catch {}
}
export const demoProgress = () => {
  const role = S.session ? ACCOUNTS[S.session]!.role : 'none';
  return new Set([...S.done].filter((k) => k.startsWith(`${role}:`)).map((k) => k.slice(role.length + 1)));
};

const WHEN = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Indian/Maldives' });
export const fmtWhen = (t: number) => WHEN.format(new Date(t));

/**
 * Queue the messages for one event. Only signed-in app accounts get them (the sample players are not real mailboxes).
 * Email always; SMS only when `sms` is true. `sendAt` in the future makes the message "scheduled", like a reminder job.
 */
export function notify(userId: string, kind: string, subject: string, body: string, o: { sms?: boolean; sendAt?: number } = {}) {
  const hit = Object.entries(ACCOUNTS).find(([, a]) => a.id === userId);
  if (!hit) return;
  const now = Date.now();
  const status = o.sendAt && o.sendAt > now ? 'scheduled' : 'sent';
  const base = { userId, at: now, kind, subject, body, status: status as Notice['status'], ...(o.sendAt ? { sendAt: o.sendAt } : {}) };
  hooks.changed();
  S.notices.push({ id: `n${S.seq++}`, channel: 'email', to: hit[0], ...base });
  if (o.sms) S.notices.push({ id: `n${S.seq++}`, channel: 'sms', to: '+960 7•• ••••', ...base, body: body.length > 140 ? `${body.slice(0, 137)}…` : body });
}

/** Adds one to a player's completed sessions or no-shows. This is what feeds waitlist priority and the player's Settings. */
export function bumpStat(userId: string, key: 'completed' | 'noShows') {
  const sample = PLAYERS.find((p) => p.id === userId);
  if (sample) sample[key]++;
  else {
    const start = userId === ME.id ? { completed: ME.completed, noShows: ME.noShows } : userId === 'me' ? { completed: 22, noShows: 0 } : { completed: 0, noShows: 0 };
    const s = S.stats.get(userId) ?? start;
    s[key]++;
    S.stats.set(userId, s);
  }
  if (userId === ME.id) ME[key]++;
}

export const ref = () => {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const p = (n: number) => Array.from({ length: n }, () => A[Math.floor(Math.random() * A.length)]).join('');
  return `CP-${p(3)}-${p(4)}`;
};
export const uid = () => `x${Date.now().toString(36)}${(S.seq++).toString(36)}`;
export const keyOf = (courtId: string, t: number) => `${courtId}|${localDate(t)}`;
export function index(b: Booking) {
  const k = keyOf(b.courtId, b.start);
  const l = S.byKey.get(k) ?? [];
  l.push(b);
  S.byKey.set(k, l);
}
export const ACTIVE = new Set(['HELD', 'CONFIRMED', 'CHECKED_IN']);

export function pushB(b: Booking) {
  S.bookings.push(b);
  return b;
}
export function overlaps(courtId: string, start: number, end: number, ignore?: string): Booking | undefined {
  for (let d = -1; d <= 1; d++) {
    const l = S.byKey.get(`${courtId}|${localDate(start + d * DAY)}`) ?? [];
    const hit = l.find((b) => b.id !== ignore && ACTIVE.has(b.status) && b.start < end && b.end > start);
    if (hit) return hit;
  }
  return undefined;
}

// ---------------------------------------------------------------- audit (hash-chained, append-only)
/** Canonical JSON: object keys sorted at every depth, so equal data always hashes the same. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(v) ?? 'null';
}
const entryHash = (prev: string | null, a: Pick<Audit, 'chain' | 'bookingId' | 'courtId' | 'event' | 'actorType' | 'actorName' | 'payload' | 'at'>) =>
  sha256(canonical({ v: 1, prev: prev ?? 'GENESIS', chain: a.chain, booking: a.bookingId, court: a.courtId, event: a.event, actor: [a.actorType, a.actorName], payload: a.payload, at: a.at }));

export function audit(actor: { type: string; name?: string | null }, event: string, courtId: string | null, bookingId: string | null, payload: J) {
  const chain = courtId ?? 'global';
  const prev = [...S.audit].reverse().find((a) => a.chain === chain)?.hash ?? null;
  const at = Date.now();
  const e = { chain, bookingId, courtId, event, actorType: actor.type, actorName: actor.name ?? null, payload, at };
  S.audit.push({ id: S.audit.length + 1, ...e, prev, hash: entryHash(prev, e) });
  hooks.changed();
}
/** Re-hashes every chain from its first entry. Returns the ids of entries whose link or hash does not match. */
export function verifyAudit() {
  const last = new Map<string, string | null>();
  const broken: number[] = [];
  for (const a of S.audit) {
    const prev = last.get(a.chain) ?? null;
    if (a.prev !== prev || entryHash(prev, a) !== a.hash) broken.push(a.id);
    last.set(a.chain, a.hash);
  }
  return { intact: broken.length === 0, chains: last.size, entries: S.audit.length, broken: broken.slice(0, 20), algorithm: 'SHA-256 over canonical JSON (sorted keys), one chain per court' };
}

// ---------------------------------------------------------------- domain helpers
// A regional admin manages every facility on the islands of their region, including ones added later.
export const me = () => {
  if (!S.session) return null;
  const a = ACCOUNTS[S.session]!;
  return { ...a, email: S.session, facilities: a.region ? FAC.filter((f) => regionOf(f.island) === a.region).map((f) => f.id) : ([] as string[]) };
};
export class HttpErr extends Error {
  constructor(public status: number, public code: string, msg: string) {
    super(msg);
  }
}
export const need = () => {
  const u = me();
  if (!u) throw new HttpErr(401, 'UNAUTHENTICATED', 'Sign in required');
  return u;
};
export const needAdmin = () => {
  const u = need();
  if (u.role === 'USER') throw new HttpErr(403, 'FORBIDDEN', 'You do not have access to this resource');
  return u;
};
export const scopeOf = (u: ReturnType<typeof need>) => (u.role === 'SUPER_ADMIN' ? null : u.facilities);
export const inScope = (scope: string[] | null, facilityId: string) => !scope || scope.includes(facilityId);
