import { createHash } from 'node:crypto';

export type J = Record<string, any>;

export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;
export const OFF = 5 * HOUR; // Maldives is UTC+5 with no daylight saving
export const HOLD_MIN = 15;
export const FRI_FROM = 690; // Friday prayer closure 11:30 to 13:30, in minutes after local midnight
export const FRI_TO = 810;
export const HORIZON_DAYS = 14;
export const MAX_UPCOMING = 6;

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export const localDate = (t: number) => new Date(t + OFF).toISOString().slice(0, 10);
export const localToUtc = (date: string, min: number) => Date.parse(`${date}T00:00:00Z`) + min * MIN - OFF;
export const dowOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
export const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const hm = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
export const localMin = (t: number) => {
  const d = new Date(t + OFF);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
export const iso = (t: number | Date) => new Date(t).toISOString();

/** Deterministic random numbers, so the sample data is the same every time it is generated. */
export function rng(seed: string) {
  let s = parseInt(sha256(seed).slice(0, 8), 16) || 1;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

/** Canonical JSON: object keys sorted at every depth, so equal data always hashes the same. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(v) ?? 'null';
}
