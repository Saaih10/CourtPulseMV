
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { SWRConfig } from 'swr';
import { fetcher } from '@/lib/api';
import { localDate } from '@/lib/format';
import type { Island, Sport } from '@/lib/types';
import { installDemo } from '@/lib/demo';
import { REAL } from '@/lib/mode';
import { LangProvider } from '@/lib/i18n';

// CourtPulse MV runs as a self-contained demo: /api/* and the live stream are served
// in the browser from sample data (see lib/demo.ts). There is no server build.
if (typeof window !== 'undefined' && !REAL) installDemo();

/* ------------------------------------------------------------------ filters */
export interface Filters {
  island: Island | null;
  sport: Sport | null;
  from: string;
  to: string;
  nearMe: boolean;
  coords: { lat: number; lng: number } | null;
  geoError: string | null;
}

interface FiltersCtx extends Filters {
  set: (patch: Partial<Filters>) => void;
  toggleNearMe: () => void;
}

const FiltersContext = createContext<FiltersCtx | null>(null);

export function useFilters(): FiltersCtx {
  const ctx = useContext(FiltersContext);
  if (!ctx) throw new Error('useFilters outside provider');
  return ctx;
}

function FiltersProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<Filters>({
    island: 'HULHUMALE_2',
    sport: 'FUTSAL',
    from: localDate(),
    to: localDate(new Date(), 6),
    nearMe: false,
    coords: null,
    geoError: null,
  });
  const set = useCallback((patch: Partial<Filters>) => setState((s) => ({ ...s, ...patch })), []);
  const toggleNearMe = useCallback(() => {
    setState((s) => {
      if (s.nearMe) return { ...s, nearMe: false, coords: null, geoError: null };
      if (!('geolocation' in navigator)) return { ...s, geoError: 'Location is not available in this browser' };
      navigator.geolocation.getCurrentPosition(
        (p) => setState((x) => ({ ...x, nearMe: true, coords: { lat: p.coords.latitude, lng: p.coords.longitude }, geoError: null })),
        (e) => setState((x) => ({ ...x, nearMe: false, coords: null, geoError: e.message || 'Location permission denied' })),
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 60_000 },
      );
      return { ...s, geoError: null };
    });
  }, []);
  const value = useMemo(() => ({ ...state, set, toggleNearMe }), [state, set, toggleNearMe]);
  return <FiltersContext.Provider value={value}>{children}</FiltersContext.Provider>;
}

/* ------------------------------------------------------------------ toasts */
type ToastKind = 'success' | 'error' | 'info' | 'hold';
interface Toast {
  id: number;
  kind: ToastKind;
  title: string;
  body?: string;
}
const ToastContext = createContext<(t: Omit<Toast, 'id'>) => void>(() => undefined);
export const useToast = () => useContext(ToastContext);

const TOAST_STYLE: Record<ToastKind, string> = {
  success: 'border-primary-border bg-primary-subtle text-primary',
  error: 'border-conflict-border bg-conflict-subtle text-conflict-text',
  info: 'border-line-strong bg-card text-ink',
  hold: 'border-hold bg-hold-subtle text-hold-text',
};

function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((t: Omit<Toast, 'id'>) => {
    const id = Date.now() + Math.random();
    setToasts((x) => [...x, { ...t, id }]);
    setTimeout(() => setToasts((x) => x.filter((y) => y.id !== id)), 6000);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed right-4 bottom-20 z-[60] flex w-[360px] max-w-[calc(100vw-2rem)] flex-col gap-2 md:bottom-4">
        {toasts.map((t) => (
          <div key={t.id} role="status" className={`pointer-events-auto rounded-lg border px-4 py-3 shadow-lg ${TOAST_STYLE[t.kind]}`}>
            <p className="text-sm font-semibold">{t.title}</p>
            {t.body && <p className="mt-0.5 text-[13px] text-ink-2">{t.body}</p>}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

/* ------------------------------------------------------------------ live stream */
export type StreamStatus = 'connecting' | 'live' | 'polling';
export interface AvailabilityEvent {
  courtId: string;
  start: string;
  end: string;
  change: string;
  at: string;
}
export interface UserEvent {
  userId: string;
  kind: 'WAITLIST_OFFER' | 'WAITLIST_OFFER_EXPIRED' | 'BOOKING_UPDATED' | 'BOOKING_NO_SHOW' | 'DEMO_STEP';
  data: Record<string, string>;
  at: string;
}
interface StreamCtx {
  status: StreamStatus;
  lastSyncAt: number | null;
  onAvailability: (fn: (e: AvailabilityEvent) => void) => () => void;
  onUser: (fn: (e: UserEvent) => void) => () => void;
}
const StreamContext = createContext<StreamCtx | null>(null);
export function useStream(): StreamCtx {
  const ctx = useContext(StreamContext);
  if (!ctx) throw new Error('useStream outside provider');
  return ctx;
}

/**
 * One EventSource per signed-in session (mounted inside AppShell and keyed by
 * user id, so it reconnects with the right cookie after sign-in or sign-out). After 3 consecutive failures it switches
 * to "polling": consumers then refresh on an interval, and the stream keeps
 * retrying in the background every 30s.
 */
export function StreamProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<StreamStatus>('connecting');
  const [lastSyncAt, setLastSyncAt] = useState<number | null>(null);
  const availL = useRef(new Set<(e: AvailabilityEvent) => void>());
  const userL = useRef(new Set<(e: UserEvent) => void>());

  useEffect(() => {
    let es: EventSource | null = null;
    let failures = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let closed = false;
    const connect = () => {
      es = new EventSource('/api/stream/availability');
      es.addEventListener('hello', () => {
        failures = 0;
        setStatus('live');
        setLastSyncAt(Date.now());
      });
      es.addEventListener('availability', (m) => {
        setLastSyncAt(Date.now());
        const ev = JSON.parse((m as MessageEvent).data) as AvailabilityEvent;
        availL.current.forEach((fn) => fn(ev));
      });
      es.addEventListener('user', (m) => {
        setLastSyncAt(Date.now());
        const ev = JSON.parse((m as MessageEvent).data) as UserEvent;
        // A guided-tour step the server recorded: tell the demo bar so it can tick the step off.
        if (ev.kind === 'DEMO_STEP') window.dispatchEvent(new CustomEvent('cp-demo', { detail: ev.data.step }));
        userL.current.forEach((fn) => fn(ev));
      });
      es.onerror = () => {
        failures += 1;
        if (failures >= 3) {
          setStatus('polling');
          es?.close();
          if (!closed) retry = setTimeout(connect, 30_000);
        } else setStatus('connecting');
      };
    };
    connect();
    return () => {
      closed = true;
      clearTimeout(retry);
      es?.close();
    };
  }, []);

  const value = useMemo<StreamCtx>(
    () => ({
      status,
      lastSyncAt,
      onAvailability: (fn) => {
        availL.current.add(fn);
        return () => availL.current.delete(fn);
      },
      onUser: (fn) => {
        userL.current.add(fn);
        return () => userL.current.delete(fn);
      },
    }),
    [status, lastSyncAt],
  );
  return <StreamContext.Provider value={value}>{children}</StreamContext.Provider>;
}

export function Providers({ children }: { children: ReactNode }) {
  return (
    <SWRConfig value={{ fetcher, revalidateOnFocus: true, shouldRetryOnError: false }}>
      <LangProvider>
        <ToastProvider>
          <FiltersProvider>{children}</FiltersProvider>
        </ToastProvider>
      </LangProvider>
    </SWRConfig>
  );
}
