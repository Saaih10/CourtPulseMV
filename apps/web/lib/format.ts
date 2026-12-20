const TZ = 'Indian/Maldives';

export const fmtTime = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: TZ }).format(new Date(iso));

export const fmtDay = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: TZ }).format(new Date(iso));

export const fmtDateLong = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: TZ }).format(new Date(iso));

export const fmtMvr = (n: number) => `MVR ${n.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;

/** YYYY-MM-DD in Maldives time. */
export function localDate(d = new Date(), addDays = 0): string {
  const shifted = new Date(d.getTime() + 5 * 3_600_000 + addDays * 86_400_000);
  return shifted.toISOString().slice(0, 10);
}

export const dayParts = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`);
  return {
    dow: new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' }).format(d),
    day: d.getUTCDate(),
    month: new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC' }).format(d),
  };
};

export const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const SPORT_LABEL = { FUTSAL: 'Futsal', BADMINTON: 'Badminton', TURF_FOOTBALL: 'Turf Football' } as const;
export const ISLAND_LABEL = { MALE: 'Malé', HULHUMALE_1: 'Hulhumalé Phase 1', HULHUMALE_2: 'Hulhumalé Phase 2' } as const;

export function countdown(msLeft: number): string {
  const s = Math.max(0, Math.floor(msLeft / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
