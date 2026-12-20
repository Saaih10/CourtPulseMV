// Front-desk booking for a player who walks up without the app.
import { useEffect, useMemo, useRef, useState } from 'react';
import useSWR from 'swr';
import { api, ApiError, idem, newIdemKey } from '@/lib/api';
import { fmtMvr, fmtTime } from '@/lib/format';
import type { Court } from '@/lib/types';
import { Icon } from './icons';
import { useToast } from './providers';
import { Button, Card, Segmented } from './ui';
import { T } from '@/lib/i18n';

interface WalkInSlot {
  start: string;
  end: string;
  label: string;
  priceMvr: number;
  inProgress: boolean;
}

export function WalkInCard({ onBooked }: { onBooked: () => void }) {
  const toast = useToast();
  const facs = useSWR<{ facilities: { id: string; name: string }[] }>('/api/admin/facilities');
  const courts = useSWR<{ courts: Court[] }>('/api/courts');
  const [facilityId, setFacilityId] = useState('');
  const [courtId, setCourtId] = useState('');
  const [duration, setDuration] = useState<60 | 90>(60);
  const [channel, setChannel] = useState<'WALK_IN' | 'PHONE'>('WALK_IN');
  const [dayOffset, setDayOffset] = useState(0);
  const [phone, setPhone] = useState('');
  const [start, setStart] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ ref: string; guest: string; court: string; when: string; mvr: number; status: string } | null>(null);

  const facilityCourts = useMemo(() => (courts.data?.courts ?? []).filter((c) => c.facilityId === facilityId), [courts.data, facilityId]);
  useEffect(() => {
    if (!facilityId && facs.data?.facilities[0]) setFacilityId(facs.data.facilities[0].id);
  }, [facs.data, facilityId]);
  useEffect(() => {
    if (!facilityCourts.some((c) => c.id === courtId)) setCourtId(facilityCourts[0]?.id ?? '');
  }, [facilityCourts, courtId]);
  // 90-minute slots only make sense on turf pitches.
  const court = facilityCourts.find((c) => c.id === courtId);
  useEffect(() => {
    if (court && court.sport !== 'TURF_FOOTBALL' && duration === 90) setDuration(60);
  }, [court, duration]);

  // Dates in Maldives time (UTC+5), today and up to 14 days ahead.
  const days = useMemo(
    () =>
      Array.from({ length: 15 }, (_, i) => {
        const t = Date.now() + 5 * 3_600_000 + i * 86_400_000;
        const iso = new Date(t).toISOString().slice(0, 10);
        const label = new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
        return { iso, label: i === 0 ? `Today · ${label}` : i === 1 ? `Tomorrow · ${label}` : label };
      }),
    [],
  );
  const date = days[dayOffset]!.iso;
  // A walk-in is at the desk now; a phone booking can be for any day in the booking window.
  useEffect(() => {
    if (channel === 'WALK_IN') setDayOffset((d) => (d > 1 ? 0 : d));
  }, [channel]);
  const slots = useSWR<{ slots: WalkInSlot[] }>(courtId ? `/api/admin/walk-in/slots?courtId=${courtId}&date=${date}&duration=${duration}` : null, { refreshInterval: 20000 });
  useEffect(() => setStart(null), [courtId, date, duration]);

  const chosen = slots.data?.slots.find((s) => s.start === start);
  const nonce = useRef(newIdemKey());
  const submit = async () => {
    if (!chosen || !court) return;
    setBusy(true);
    try {
      const r = await api<{ booking: { ref: string; status: string; guestName: string; collectMvr: number } }>('/api/admin/walk-in', {
        method: 'POST',
        headers: idem(`${nonce.current}:${courtId}:${chosen.start}:${duration}:${name.trim()}:${channel}:${phone}`),
        json: { courtId, start: chosen.start, durationMinutes: duration, guestName: name, channel, guestPhone: channel === 'PHONE' ? phone : undefined },
      });
      setDone({ ref: r.booking.ref, guest: r.booking.guestName, court: court.name, when: `${fmtTime(chosen.start)}–${fmtTime(chosen.end)}`, mvr: r.booking.collectMvr, status: r.booking.status });
      nonce.current = newIdemKey();
      setName('');
      setPhone('');
      setStart(null);
      toast({ kind: 'success', title: `Booked for ${r.booking.guestName}`, body: `${r.booking.ref} · collect ${fmtMvr(r.booking.collectMvr)} at the desk.` });
      onBooked();
    } catch (err) {
      const e = err as ApiError;
      toast({ kind: 'error', title: e.code === 'SLOT_CONFLICT' ? 'Someone just took that slot' : 'Could not book', body: e.message });
    } finally {
      void slots.mutate();
      setBusy(false);
    }
  };

  return (
    <Card className="flex flex-col gap-3 p-4">
      <div>
        <h2 className="text-base font-semibold"><T>Front-desk booking</T></h2>
        <p className="mt-0.5 text-xs text-ink-2">For a player at the desk or a caller on the phone. It uses the same overlap check as online bookings, and is recorded in the audit log under your name.</p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1 text-xs font-medium text-ink-2">
          Facility
          <select value={facilityId} onChange={(e) => setFacilityId(e.target.value)} className="h-9 rounded-md border border-line-strong bg-card px-2 text-[13px] text-ink">
            {facs.data?.facilities.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-ink-2">
          Court
          <select value={courtId} onChange={(e) => setCourtId(e.target.value)} className="h-9 rounded-md border border-line-strong bg-card px-2 text-[13px] text-ink">
            {facilityCourts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        <Segmented size="sm" label="Booking type" value={channel} onChange={setChannel} options={[{ value: 'WALK_IN', label: 'Walk-in' }, { value: 'PHONE', label: 'Phone booking' }]} />
        <label className="sr-only" htmlFor="fd-date">Date</label>
        <select id="fd-date" value={dayOffset} onChange={(e) => setDayOffset(Number(e.target.value))} className="h-9 rounded-md border border-line-strong bg-card px-2 text-[13px]">
          {days.slice(0, channel === 'WALK_IN' ? 2 : 15).map((d, i) => (
            <option key={d.iso} value={i}>{d.label}</option>
          ))}
        </select>
        {court?.sport === 'TURF_FOOTBALL' && (
          <Segmented size="sm" label="Length" value={duration} onChange={setDuration} options={[{ value: 60, label: '60 min' }, { value: 90, label: '90 min' }]} />
        )}
      </div>
      <div role="radiogroup" aria-label="Free time slots" className="flex max-h-[132px] flex-wrap gap-1.5 overflow-y-auto">
        {!slots.data ? (
          <span className="text-xs text-ink-2">Loading free slots…</span>
        ) : slots.data.slots.length === 0 ? (
          <span className="text-xs text-ink-2">No free slots left on this day on this court.</span>
        ) : (
          slots.data.slots.map((s) => (
            <button
              key={s.start}
              role="radio"
              aria-checked={start === s.start}
              onClick={() => setStart(s.start)}
              className={`tnum h-9 rounded-md border px-2.5 text-[13px] font-medium ${start === s.start ? 'border-primary bg-primary text-white' : 'border-line-strong bg-card hover:border-primary hover:bg-primary-subtle'}`}
            >
              {s.label}
              {s.inProgress && <span className="ml-1 text-[10px] font-semibold uppercase opacity-80">now</span>}
            </button>
          ))
        )}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        className="flex flex-col gap-2"
      >
        <label className="flex flex-col gap-1 text-xs font-medium text-ink-2">
          {channel === 'PHONE' ? 'Caller’s name' : 'Player’s name'}
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoComplete="off" placeholder="e.g. Hassan Z." className="h-9 rounded-md border border-line-strong px-2.5 text-[13px] text-ink" />
        </label>
        {channel === 'PHONE' && (
          <label className="flex flex-col gap-1 text-xs font-medium text-ink-2">
            Phone number
            <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" maxLength={16} autoComplete="off" placeholder="e.g. 777 1234" className="h-9 rounded-md border border-line-strong px-2.5 text-[13px] text-ink" />
          </label>
        )}
        <Button type="submit" variant="primary" disabled={busy || !chosen || name.trim().length < 2 || (channel === 'PHONE' && phone.replace(/\D/g, '').length < 7)}>
          <Icon name="plus" size={16} />
          {chosen ? `Book ${chosen.label} · ${fmtMvr(chosen.priceMvr)}` : 'Pick a time'}
        </Button>
      </form>
      {done && (
        <div role="status" className="flex gap-2.5 rounded-lg border border-primary-border bg-primary-subtle px-3 py-2.5 text-xs">
          <Icon name="check" size={18} className="text-primary" />
          <div className="flex flex-col">
            <strong className="text-[13px] text-primary">
              {done.ref} · {done.guest}
            </strong>
            <span className="text-ink-2">
              {done.court} · {done.when} · {done.status === 'CHECKED_IN' ? 'checked in' : 'confirmed'}
            </span>
            <span className="tnum text-ink-2">Collect {fmtMvr(done.mvr)} at the desk.</span>
          </div>
        </div>
      )}
    </Card>
  );
}
