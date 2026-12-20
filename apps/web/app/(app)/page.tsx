
import dynamic from '@/lib/dynamic';
import { useRouter } from '@/lib/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import useSWR, { useSWRConfig } from 'swr';
import { Icon } from '@/components/icons';
import { useFilters, useStream, useToast } from '@/components/providers';
import { SlotLegend, SlotMatrix } from '@/components/slot-matrix';
import { useOnline } from '@/lib/online';
import { LoadError, Button, Empty, Segmented, Skeleton } from '@/components/ui';
import { api, ApiError, idem, newIdemKey } from '@/lib/api';
import { dayParts, fmtMvr, fmtTime, ISLAND_LABEL, SPORT_LABEL } from '@/lib/format';
import type { Booking, Court, Recommendation, Slot, WaitlistEntry } from '@/lib/types';
import { T } from '@/lib/i18n';

const CourtMap = dynamic(() => import('@/components/court-map'), {
  ssr: false,
  loading: () => <Skeleton className="h-full min-h-[420px] w-full" />,
});

type View = 'list' | 'map' | 'split';
type Sort = 'match' | 'distance' | 'price' | 'availability';
const TIMES = ['07:00', '09:00', '16:00', '17:00', '18:00', '19:00', '20:00', '21:00', '22:00'];

function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  const d = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (d <= end && out.length < 7) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

export default function DiscoverPage() {
  const f = useFilters();
  const stream = useStream();
  const toast = useToast();
  const router = useRouter();
  const { mutate: globalMutate } = useSWRConfig();
  const online = useOnline();
  const bookKey = useRef(newIdemKey());
  const [q, setQ] = useState('');
  const [view, setView] = useState<View>('list');
  const [more, setMore] = useState(false);
  const [radius, setRadius] = useState(12);
  const [surface, setSurface] = useState<'any' | 'indoor' | 'outdoor'>('any');
  const moreRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const [sort, setSort] = useState<Sort>('match');
  const [time, setTime] = useState('20:00');
  const [duration, setDuration] = useState<60 | 90>(60);
  const days = useMemo(() => daysBetween(f.from, f.to), [f.from, f.to]);
  const [day, setDay] = useState(days[0]!);
  const [courtId, setCourtId] = useState<string | null>(null);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!days.includes(day)) setDay(days[0]!);
  }, [days, day]);

  const geo = f.nearMe && f.coords ? `&lat=${f.coords.lat}&lng=${f.coords.lng}` : '';
  const base = `sport=${f.sport ?? ''}&island=${f.island ?? ''}${geo}`.replace(/(^|&)\w+=(?=&|$)/g, '');
  const polling = stream.status !== 'live' ? 15000 : 0;

  const courtsRes = useSWR<{ courts: Court[] }>(`/api/courts?${base}&date=${day}${q ? `&q=${encodeURIComponent(q)}` : ''}${f.nearMe ? `&radiusKm=${radius}` : ''}`, {
    keepPreviousData: true,
    refreshInterval: polling,
  });
  const recRes = useSWR<{ engine: string; modelVersion: string | null; results: Recommendation[] }>(
    `/api/recommendations?${base}&date=${day}&time=${time}&duration=${duration}`,
    { keepPreviousData: true },
  );
  const recs = useMemo(() => new Map((recRes.data?.results ?? []).map((r) => [r.courtId, r])), [recRes.data]);

  const courts = useMemo(() => {
    const list = (courtsRes.data?.courts ?? []).filter((c) => surface === 'any' || (surface === 'indoor') === c.indoor);
    const score = (c: Court) => recs.get(c.id)?.score ?? -1;
    if (sort === 'match') list.sort((a, b) => score(b) - score(a));
    if (sort === 'distance') list.sort((a, b) => (a.distanceKm ?? 99) - (b.distanceKm ?? 99));
    if (sort === 'price') list.sort((a, b) => a.baseRateMvr - b.baseRateMvr);
    if (sort === 'availability') list.sort((a, b) => b.openSlots - a.openSlots);
    return list;
  }, [courtsRes.data, recs, sort, surface]);

  // The details view closes if its court drops out of the filtered list.
  useEffect(() => {
    if (courtId && courtsRes.data && !courts.some((c) => c.id === courtId)) setCourtId(null);
  }, [courts, courtId, courtsRes.data]);
  const court = courts.find((c) => c.id === courtId) ?? null;
  const openCourt = (id: string) => {
    openerRef.current = document.activeElement as HTMLElement | null;
    setCourtId(id);
  };
  const closeCourt = () => {
    setCourtId(null);
    setTimeout(() => openerRef.current?.focus(), 0);
  };
  useEffect(() => {
    if (court) backRef.current?.focus();
  }, [court?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (more) setMore(false);
      else if (courtId && !document.querySelector('dialog[open]')) closeCourt();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [more, courtId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!more) return;
    const close = (e: MouseEvent) => !moreRef.current?.contains(e.target as Node) && setMore(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [more]);

  const availKey = court ? `/api/courts/${court.id}/availability?date=${day}&duration=${duration}` : null;
  const avail = useSWR<{ court: { id: string }; date: string; duration: number; slots: Slot[]; syncedAt: string }>(availKey, { refreshInterval: polling, keepPreviousData: true });

  // Live updates: refresh the open court's slots and the directory counts.
  const refreshTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(
    () =>
      stream.onAvailability((e) => {
        if (e.courtId === court?.id) void avail.mutate();
        clearTimeout(refreshTimer.current);
        refreshTimer.current = setTimeout(() => void courtsRes.mutate(), 1500);
      }),
    [stream, court?.id, avail, courtsRes],
  );

  // When court/day/duration/time change, preselect the requested time once slots arrive;
  // live updates afterwards only refresh the state of the slot already chosen.
  const preselect = useRef(true);
  useEffect(() => {
    preselect.current = true;
  }, [court?.id, day, duration, time]);
  useEffect(() => {
    const data = avail.data;
    if (!data || data.court.id !== court?.id || data.date !== day || data.duration !== duration) return; // stale (previous key)
    const slots = data.slots;
    if (preselect.current) {
      preselect.current = false;
      const s = slots.find((x) => x.label === time) ?? null;
      setSlot(s && (s.state === 'AVAILABLE' || s.state === 'BOOKED') ? s : null);
    } else {
      setSlot((cur) => (cur ? slots.find((x) => x.start === cur.start) ?? null : null));
    }
  }, [avail.data, court?.id, day, duration, time]);

  // Soft "in checkout" lock so other players see the slot is being booked.
  useEffect(() => {
    if (!court || !slot || slot.state !== 'AVAILABLE') return;
    const body = { courtId: court.id, start: slot.start };
    api('/api/locks', { method: 'POST', json: body }).catch(() => undefined);
    return () => void api('/api/locks', { method: 'DELETE', json: body }).catch(() => undefined);
  }, [court, slot]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'INPUT' || (e.target as HTMLElement).tagName === 'SELECT') return;
      if (e.key === '1') setDuration(60);
      if (e.key === '2') setDuration(90);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const rec = court ? recs.get(court.id) : undefined;
  const mode = slot ? (slot.state === 'AVAILABLE' || slot.state === 'LOCKED_BY_YOU' ? 'book' : slot.state === 'BOOKED' ? 'wait' : 'none') : 'none';

  const book = async () => {
    if (!court || !slot) return;
    setBusy(true);
    try {
      const { booking } = await api<{ booking: Booking }>('/api/bookings', { method: 'POST', headers: idem(`${bookKey.current}:${court.id}:${slot.start}:${duration}`), json: { courtId: court.id, start: slot.start, durationMinutes: duration } });
      bookKey.current = newIdemKey();
      toast({ kind: 'success', title: `Booked ${court.facilityName} · ${court.name}`, body: `${fmtTime(booking.start)}–${fmtTime(booking.end)} · ${fmtMvr(booking.priceMvr)}` });
      await globalMutate('/api/bookings');
      router.push(`/bookings?pass=${booking.id}`);
    } catch (err) {
      const e = err as ApiError;
      toast({ kind: 'error', title: e.code === 'SLOT_CONFLICT' ? 'That slot was just taken' : 'Booking failed', body: e.message });
      void avail.mutate();
    } finally {
      setBusy(false);
    }
  };

  const joinWaitlist = async () => {
    if (!court || !slot) return;
    setBusy(true);
    const prefs = JSON.parse(localStorage.getItem('cp:waitlist-prefs') ?? '{}');
    try {
      const { entry } = await api<{ entry: WaitlistEntry }>('/api/waitlist', {
        method: 'POST',
        json: { courtId: court.id, start: slot.start, durationMinutes: duration, flexMinutes: prefs.flexMinutes ?? 15, anyCourtInFacility: prefs.anyCourtInFacility ?? true, maxPriceMvr: prefs.maxPriceMvr ?? null },
      });
      toast({ kind: 'hold', title: `You're #${entry.position} on the waitlist`, body: "We'll hold the slot for you for 15 minutes if it opens." });
      await globalMutate('/api/waitlist');
      router.push('/waitlists');
    } catch (err) {
      toast({ kind: 'error', title: 'Could not join the waitlist', body: (err as ApiError).message });
      void avail.mutate();
    } finally {
      setBusy(false);
    }
  };

  // Count the courts shown in the list: the ranking endpoint leaves out courts with nothing free near the chosen time.
  const freeAtTime = courts.filter((c) => recs.get(c.id)?.available).length;
  const total = courts.length;

  const dp = dayParts(day);
  const live = stream.status === 'live';

  return (
    <div className="mx-auto flex max-w-[1180px] flex-col gap-4">
      <section className="flex min-w-0 flex-col gap-3.5" aria-label="Courts">
        <div className="flex flex-wrap items-end gap-2 sm:gap-3">
          <div className="min-w-[200px] flex-1 max-sm:basis-full">
            <h1 className="text-[22px] leading-7 font-semibold tracking-tight"><T>Discover courts</T></h1>
            <p className="tnum mt-0.5 text-[13px] text-ink-2">
              {courtsRes.data ? `${courts.length} ${f.sport ? SPORT_LABEL[f.sport].toLowerCase() : ''} courts` : 'Loading courts'}
              {f.nearMe && f.coords ? ` within ${radius} km of you` : ''}
            </p>
          </div>
          <label className="flex h-10 w-full items-center gap-2 rounded-md border border-line-strong bg-card px-2.5 sm:w-[240px]">
            <Icon name="search" size={16} className="text-ink-3" />
            <span className="sr-only">Search courts</span>
            <input id="court-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search court or facility  ( / )" className="w-full bg-transparent text-[13px] outline-none" />
          </label>
          <div ref={moreRef} className="relative">
            <button
              onClick={() => setMore((m) => !m)}
              aria-expanded={more}
              aria-haspopup="dialog"
              aria-label="More filters"
              className="flex h-10 items-center gap-1.5 rounded-md border border-line-strong bg-card px-3 text-[13px] font-medium text-ink-2 hover:text-ink"
            >
              <Icon name="sliders" size={16} />
              <span aria-hidden="true" className="sm:hidden">Filters</span>
              <span aria-hidden="true" className="max-sm:hidden">More filters</span>
              {(surface !== 'any' || (f.nearMe && radius !== 12)) && <span className="size-1.5 rounded-full bg-primary" aria-label="filters on" />}
            </button>
            {more && (
              <div role="dialog" aria-label="More filters" className="absolute top-12 right-0 z-30 flex w-[300px] max-w-[calc(100vw-2rem)] flex-col gap-3.5 rounded-lg border border-line bg-card p-3.5 shadow-xl">
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs font-semibold text-ink-2">Sort by</span>
                  <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="h-10 rounded-md border border-line-strong bg-card px-2 text-[13px]">
                    <option value="match">Best match</option>
                    <option value="distance">Distance</option>
                    <option value="price">Price</option>
                    <option value="availability">Availability</option>
                  </select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs font-semibold text-ink-2">Surface</span>
                  <Segmented label="Surface" value={surface} onChange={setSurface} options={[{ value: 'any', label: 'Any' }, { value: 'indoor', label: 'Indoor' }, { value: 'outdoor', label: 'Outdoor' }]} />
                </div>
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs font-semibold text-ink-2">Radius from you</span>
                  <Segmented label="Radius" value={radius} onChange={setRadius} options={[{ value: 5, label: '5 km' }, { value: 12, label: '12 km' }, { value: 25, label: '25 km' }]} />
                  {!f.nearMe && <span className="text-xs text-ink-3">Turn on Near Me in the top bar to use the radius.</span>}
                </div>
                <div className="border-t border-line pt-2.5 text-xs text-ink-2">
                  <span className="font-semibold">Shortcuts:</span> <kbd className="rounded border border-line-strong px-1">/</kbd> search · <kbd className="rounded border border-line-strong px-1">1</kbd> / <kbd className="rounded border border-line-strong px-1">2</kbd> 60 or 90 min · <kbd className="rounded border border-line-strong px-1">?</kbd> all shortcuts
                </div>
                <button onClick={() => { setSurface('any'); setRadius(12); setSort('match'); }} className="h-10 rounded-md border border-line-strong text-[13px] font-medium hover:bg-subtle">
                  Clear more filters
                </button>
              </div>
            )}
          </div>
          <label className="flex h-10 items-center gap-1.5 rounded-md border border-line-strong bg-card px-2.5 text-[13px] text-ink-2">
            <span className="max-sm:sr-only">Time</span>
            <select value={time} onChange={(e) => setTime(e.target.value)} className="tnum bg-transparent font-medium text-ink outline-none">
              {TIMES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          <Segmented label="View" value={view} onChange={setView} options={[{ value: 'list', label: 'List' }, { value: 'map', label: 'Map' }, { value: 'split', label: 'Split' }]} />
        </div>

        {recRes.data && total > 0 && (
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-lg border border-[#99F6E4] bg-teal-subtle px-3.5 py-2.5 text-[13px] text-teal">
            <Icon name="sparkles" size={18} />
            <span className="min-w-0 flex-1">
              <strong className="font-semibold">
                {freeAtTime} of {total} courts free at {time}.
              </strong>{' '}
              {freeAtTime < total ? 'Full courts show the nearest free time instead.' : 'Pick the one that suits you.'}
            </span>
            <span className="text-xs max-sm:hidden">{recRes.data.engine === 'ai' ? 'Ranked by match score' : 'Basic ranking (match scoring is unavailable)'}</span>
          </div>
        )}

        <div className={view === 'split' ? 'grid gap-3.5 lg:grid-cols-2 lg:items-start' : ''}>
        {view !== 'list' && (
          <div className={view === 'split' ? 'h-[280px] lg:sticky lg:top-20 lg:order-2 lg:h-[calc(100dvh-10rem)]' : 'h-[560px] max-h-[calc(100dvh-14rem)] min-h-[360px]'}>
            <CourtMap courts={courts} selectedId={courtId} onSelect={openCourt} coords={f.nearMe ? f.coords : null} recs={recs} time={time} />
          </div>
        )}
        {view !== 'map' && (
          <div className={`grid gap-2.5 ${view === 'split' ? 'lg:order-1' : 'md:grid-cols-2'}`} role="list" aria-label="Court directory">
            {!courtsRes.data && !courtsRes.error && [0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-[92px]" />)}
            {courtsRes.error && !courtsRes.data && <div className="md:col-span-2"><LoadError what="courts" onRetry={() => void courtsRes.mutate()} /></div>}
            {courtsRes.data && courts.length === 0 && <div className="md:col-span-2"><Empty title="No courts match" body="Try another island or sport, clear More filters, or turn off Near Me." /></div>}
            {courts.map((c) => {
              const r = recs.get(c.id);
              return (
                <button
                  role="listitem"
                  key={c.id}
                  onClick={() => openCourt(c.id)}
                  className="flex w-full gap-3 rounded-lg border border-line bg-card p-3 text-left shadow-[0_1px_2px_rgba(15,23,42,0.06)] transition-shadow hover:border-line-strong hover:shadow-md"
                >
                  <span className={`flex size-14 shrink-0 items-center justify-center rounded-md ${c.sport === 'TURF_FOOTBALL' ? 'bg-[#15803D]' : c.sport === 'BADMINTON' ? 'bg-info' : 'bg-teal'}`}>
                    <svg width="40" height="28" viewBox="0 0 46 32" fill="none" aria-hidden="true">
                      <rect x="1" y="1" width="44" height="30" rx="1" stroke="rgba(255,255,255,.6)" strokeWidth="1.5" />
                      <path d="M23 1v30" stroke="rgba(255,255,255,.6)" strokeWidth="1.5" />
                      <circle cx="23" cy="16" r="6" stroke="rgba(255,255,255,.6)" strokeWidth="1.5" />
                    </svg>
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="text-sm leading-5 font-semibold">
                      {c.facilityName} · {c.name}
                    </span>
                    <span className="flex items-center gap-1 text-xs text-ink-2">
                      <Icon name="pin" size={13} />
                      {SPORT_LABEL[c.sport]} · {c.indoor ? 'Indoor' : 'Outdoor'}
                      {c.distanceKm != null ? ` · ${c.distanceKm.toFixed(1)} km` : ''}
                    </span>
                    {r?.reasons.length ? (
                      <span className="flex flex-wrap gap-1">
                        {r.reasons.slice(0, 2).map((reason) => (
                          <span key={reason} className="inline-flex items-center gap-1 rounded bg-teal-subtle px-1.5 py-0.5 text-xs font-medium text-teal">
                            <Icon name="sparkles" size={12} />
                            {reason}
                          </span>
                        ))}
                      </span>
                    ) : null}
                  </span>
                  <span className="tnum flex shrink-0 flex-col items-end gap-0.5">
                    <span className="text-sm font-semibold">{fmtMvr(c.baseRateMvr)}</span>
                    <span className="text-xs text-ink-2">/ hour</span>
                    <span className={`text-xs font-medium ${c.openSlots === 0 ? 'text-hold-text' : 'text-primary'}`}>{c.openSlots === 0 ? 'Waitlist only' : `${c.openSlots} ${c.openSlots === 1 ? 'slot' : 'slots'} left`}</span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
        </div>
      </section>

      {court && (
        <>
          <div className="fixed inset-0 z-40 bg-ink/30" aria-hidden="true" onClick={closeCourt} />
          <aside aria-label="Court details" className="fixed inset-y-0 right-0 z-50 flex w-full max-w-[580px] flex-col bg-card shadow-2xl sm:rounded-l-2xl">
            <header className="flex items-center gap-2 border-b border-line px-3 py-2.5">
              <button ref={backRef} onClick={closeCourt} className="flex h-10 items-center gap-1.5 rounded-md px-2.5 text-[13px] font-semibold text-primary hover:bg-primary-subtle">
                <span aria-hidden="true">←</span> Back to courts
              </button>
              <span className="flex-1" />
              <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${live ? 'bg-primary-subtle text-primary' : 'bg-hold-subtle text-hold-text'}`}>
                <span className={`size-1.5 rounded-full ${live ? 'bg-accent' : 'bg-hold'}`} />
                {live ? 'Live' : 'Polling'}
              </span>
            </header>

            <div className="flex-1 overflow-y-auto">
              <div className="flex flex-col gap-1.5 p-4 pb-3">
                <h2 className="text-lg leading-6 font-semibold">
                  {court.facilityName} · {court.name}
                </h2>
                <p className="text-[13px] text-ink-2">
                  {SPORT_LABEL[court.sport]} · {court.indoor ? 'Indoor' : 'Outdoor'} · {court.surface.replace('-', ' ')} · {ISLAND_LABEL[court.island]} · from {fmtMvr(court.baseRateMvr)} / hour
                  {court.distanceKm != null ? ` · ${court.distanceKm.toFixed(1)} km away` : ''}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  {rec && rec.reasons[0] && (
                    <span className="inline-flex items-center gap-1 rounded bg-teal-subtle px-1.5 py-0.5 text-xs font-medium text-teal">
                      <Icon name="sparkles" size={12} />
                      {rec.reasons[0]}
                    </span>
                  )}
                  <a
                    href={`https://www.google.com/maps/dir/?api=1&destination=${court.lat},${court.lng}`} title="Opens Google Maps in your browser (needs an internet connection)"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-10 items-center gap-1.5 rounded-md border border-line-strong px-3 text-[13px] font-medium hover:bg-subtle"
                  >
                    <Icon name="external" size={14} />
                    Map &amp; directions
                  </a>
                </div>
              </div>

              <div className="flex flex-col gap-3.5 border-t border-line p-4">
                <div role="tablist" aria-label="Day" className="grid grid-cols-7 gap-1.5">
                  {days.map((d) => {
                    const p = dayParts(d);
                    const on = d === day;
                    return (
                      <button
                        role="tab"
                        aria-selected={on}
                        key={d}
                        onClick={() => setDay(d)}
                        className={`tnum flex min-h-[52px] flex-col items-center justify-center rounded-md border py-1.5 ${on ? 'border-ink bg-ink text-white' : 'border-line bg-card hover:border-line-strong'}`}
                      >
                        <span className="text-[11px] font-medium">{p.dow}</span>
                        <span className="text-base font-semibold">{p.day}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">Time slots</h3>
                  <Segmented label="Duration" value={duration} onChange={setDuration} options={[{ value: 60, label: '60 min' }, { value: 90, label: '90 min' }]} />
                </div>
                {avail.data && avail.data.court.id === court?.id && avail.data.date === day && avail.data.duration === duration ? (
                  <SlotMatrix
                    large
                    slots={avail.data.slots}
                    selected={slot?.start ?? null}
                    onSelect={(sl) => {
                      // A tap always wins over the automatic preselection of the requested time.
                      preselect.current = false;
                      setSlot(sl);
                    }}
                  />
                ) : (
                  <Skeleton className="h-72" />
                )}
                <SlotLegend />
                {avail.data?.slots.some((sl) => sl.state === 'LOCKED') && (
                  <p className="flex gap-2 rounded-md border border-line bg-subtle px-2.5 py-2 text-xs text-ink-2">
                    <Icon name="lock" size={14} className="mt-px shrink-0" />
                    Locked slots are being checked out by another player right now. They update live and reopen if the player doesn&apos;t finish.
                  </p>
                )}
              </div>
            </div>

            <footer className="flex flex-col gap-2 border-t border-line bg-subtle px-4 pt-3 pb-4">
              <dl className="tnum flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-[13px]">
                <div className="flex gap-1.5">
                  <dt className="sr-only">Date</dt>
                  <dd className="font-medium">{`${dp.dow} ${dp.day} ${dp.month}`}</dd>
                </div>
                <div className="flex gap-1.5">
                  <dt className="sr-only">Time</dt>
                  <dd className="font-medium">{slot ? `${fmtTime(slot.start)}–${fmtTime(slot.end)} (${duration} min)` : 'No time selected'}</dd>
                </div>
                <div className="flex gap-1.5">
                  <dt className="sr-only">Price</dt>
                  <dd className="font-semibold">{slot ? fmtMvr(slot.priceMvr) : '—'}</dd>
                </div>
              </dl>
              <p className="flex gap-2 text-xs text-ink-2">
                <Icon name="shield" size={14} className="mt-px shrink-0 text-primary" />
                Pay at the desk in MVR. No online payment. Two people can never hold the same slot: the second booking is refused.
              </p>
              {mode === 'book' && (
                <Button variant="primary" size="lg" disabled={busy || !online} onClick={book}>
                  {!online ? 'Offline: reconnect to book' : busy ? 'Booking…' : `Book slot ${slot!.label}`}
                </Button>
              )}
              {mode === 'wait' && (
                <>
                  <p className="rounded-md border border-dashed border-teal-accent bg-teal-subtle px-2.5 py-2 text-xs text-teal">
                    <strong className="font-semibold">This slot is full.</strong> Join the waitlist: if it opens you get a 15-minute hold to claim it.
                  </p>
                  <Button variant="hold" size="lg" disabled={busy || !online} onClick={joinWaitlist}>
                    {!online ? 'Offline: reconnect to join' : `Join waitlist for ${slot!.label}`}
                  </Button>
                  {rec?.alternativeStart && (
                    <Button size="md" onClick={() => setTime(rec.alternativeStart!)}>
                      <Icon name="sparkles" size={14} className="text-teal" />
                      Try {rec.alternativeStart} instead (best match)
                    </Button>
                  )}
                </>
              )}
              {mode === 'none' && (
                <Button variant="primary" size="lg" disabled>
                  Select a time slot
                </Button>
              )}
            </footer>
          </aside>
        </>
      )}
    </div>
  );
}
