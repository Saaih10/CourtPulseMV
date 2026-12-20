import { useSyncExternalStore } from 'react';

// One shared one-second clock for every countdown on screen, so two views of the same hold can never disagree.
let now = Date.now();
let timer: ReturnType<typeof setInterval> | undefined;
const subs = new Set<() => void>();
const subscribe = (f: () => void) => {
  subs.add(f);
  if (!timer) {
    now = Date.now();
    timer = setInterval(() => {
      now = Date.now();
      subs.forEach((s) => s());
    }, 1000);
  }
  return () => {
    subs.delete(f);
    if (!subs.size && timer) {
      clearInterval(timer);
      timer = undefined;
    }
  };
};
export const useClock = () => useSyncExternalStore(subscribe, () => now, () => now);

/** Whole seconds left until a timestamp, rounded up so 00:00 means expired and 15:00 is a full hold. */
export const secondsLeft = (expiresAt: string | number, at: number) => Math.max(0, Math.ceil((new Date(expiresAt).getTime() - at) / 1000));
/** The clock time a hold ends, rounded UP to the minute in Maldives time, so it never shows earlier than the countdown reaches zero. */
export function untilClock(expiresAt: string | number): string {
  const t = Math.ceil(new Date(expiresAt).getTime() / 60_000) * 60_000;
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Indian/Maldives' }).format(t);
}
export const mmss = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
