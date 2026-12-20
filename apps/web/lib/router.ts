// In-memory router for the single-file preview (no server paths in the artifact frame).
import { useSyncExternalStore } from 'react';

type Loc = { path: string; search: string };
const fromHash = (): Loc => {
  try {
    const h = window.location.hash.replace(/^#/, '');
    const map: Record<string, string> = { bookings: '/bookings', waitlists: '/waitlists', admin: '/admin', checkin: '/admin/checkin', settings: '/settings', login: '/login' };
    return { path: map[h] ?? '/', search: '' };
  } catch {
    return { path: '/', search: '' };
  }
};
let loc: Loc = fromHash();
const subs = new Set<() => void>();
const toHash: Record<string, string> = { '/': '', '/bookings': 'bookings', '/waitlists': 'waitlists', '/admin': 'admin', '/admin/checkin': 'checkin', '/settings': 'settings', '/login': 'login' };

export function navigate(href: string, replace = false) {
  const [p, s = ''] = href.split('?');
  const path = (p || '/').replace(/\/+$/, '') || '/';
  loc = { path, search: s };
  try {
    const h = toHash[path] ?? '';
    const url = window.location.pathname + window.location.search + (h ? `#${h}` : '');
    if (replace) history.replaceState(null, '', url);
    else history.pushState(null, '', url);
  } catch {
    /* sandboxed frame: keep the in-memory route */
  }
  window.scrollTo?.(0, 0);
  subs.forEach((f) => f());
}
try {
  window.addEventListener('hashchange', () => {
    loc = fromHash();
    subs.forEach((f) => f());
  });
} catch {}

const subscribe = (f: () => void) => {
  subs.add(f);
  return () => subs.delete(f);
};
export const useLoc = () => useSyncExternalStore(subscribe, () => loc);
