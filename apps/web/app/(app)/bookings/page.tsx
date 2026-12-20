
import { useSearchParams, useRouter } from '@/lib/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import useSWR from 'swr';
import { Icon } from '@/components/icons';
import { useToast } from '@/components/providers';
import { downloadIcs } from '@/lib/download';
import { QrPassModal } from '@/components/qr-pass';
import { Button, Card, Empty, LoadError, Skeleton, StatusBadge } from '@/components/ui';
import { api, ApiError, idem } from '@/lib/api';
import { fmtDateLong, fmtDay, fmtMvr, fmtTime, SPORT_LABEL } from '@/lib/format';
import type { Booking } from '@/lib/types';
import { T } from '@/lib/i18n';

type Tab = 'all' | 'upcoming' | 'past' | 'cancelled';

function BookingsInner() {
  const params = useSearchParams();
  const router = useRouter();
  const toast = useToast();
  const { data, error, mutate } = useSWR<{ bookings: Booking[] }>('/api/bookings');
  const [tab, setTab] = useState<Tab>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pass, setPass] = useState<Booking | null>(null);
  const [passAuto, setPassAuto] = useState(false);
  const [links, setLinks] = useState<{ google: string } | null>(null);

  const now = Date.now();
  const rows = useMemo(() => {
    const all = data?.bookings ?? [];
    return all.filter((b) => {
      const end = new Date(b.end).getTime();
      if (tab === 'upcoming') return end > now && (b.status === 'CONFIRMED' || b.status === 'HELD');
      if (tab === 'past') return end <= now && b.status !== 'CANCELLED';
      if (tab === 'cancelled') return b.status === 'CANCELLED' || b.status === 'EXPIRED';
      return true;
    });
  }, [data, tab, now]);
  const counts = {
    all: data?.bookings.length ?? 0,
    upcoming: data?.bookings.filter((b) => new Date(b.end).getTime() > now && b.status === 'CONFIRMED').length ?? 0,
  };

  // ?pass=<id> opens the QR pass right after booking/claiming.
  useEffect(() => {
    const id = params.get('pass');
    if (id && data) {
      const b = data.bookings.find((x) => x.id === id);
      if (b) {
        setSelectedId(b.id);
        if (b.status === 'CONFIRMED') {
          setPass(b);
          setPassAuto(true);
        }
      }
      router.replace('/bookings');
    }
  }, [params, data, router]);
  useEffect(() => {
    if (!selectedId && rows[0]) setSelectedId(rows[0].id);
  }, [rows, selectedId]);
  const selected = data?.bookings.find((b) => b.id === selectedId) ?? null;
  useEffect(() => {
    setLinks(null);
    if (selected) api<{ google: string }>(`/api/bookings/${selected.id}/calendar-links`).then(setLinks).catch(() => undefined);
  }, [selected]);

  const cancel = async (b: Booking) => {
    if (!confirm(`Cancel ${b.ref} on ${fmtDay(b.start)} at ${fmtTime(b.start)}? The slot goes to the waitlist straight away.`)) return;
    try {
      await api(`/api/bookings/${b.id}/cancel`, { method: 'POST', headers: idem(`cancel-${b.id}`) });
      toast({ kind: 'success', title: 'Booking cancelled', body: 'The slot has been offered to the waitlist.' });
      void mutate();
    } catch (err) {
      toast({ kind: 'error', title: 'Could not cancel', body: (err as ApiError).message });
    }
  };

  return (
    <div className="flex flex-wrap items-start gap-4">
      <section className="flex min-w-0 flex-[999_1_560px] flex-col gap-3.5">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex-1">
            <h1 className="text-[22px] leading-7 font-semibold tracking-tight"><T>My bookings</T></h1>
            <p className="tnum mt-0.5 text-[13px] text-ink-2">{counts.upcoming} upcoming</p>
          </div>
        </div>
        <div role="tablist" className="flex gap-3 border-b border-line text-sm">
          {(['all', 'upcoming', 'past', 'cancelled'] as Tab[]).map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={`-mb-px min-h-10 min-w-10 border-b-2 px-2 py-2 capitalize ${tab === t ? 'border-primary font-semibold text-ink' : 'border-transparent font-medium text-ink-2 hover:text-ink'}`}
            >
              {t}
            </button>
          ))}
        </div>
        <Card className="overflow-x-auto">
          {error && !data ? (
            <LoadError what="your bookings" onRetry={() => void mutate()} />
          ) : !data ? (
            <div className="flex flex-col gap-2 p-4">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-12" />
              ))}
            </div>
          ) : rows.length === 0 ? (
            <Empty title="No bookings here yet" body="Find a court on Discover to make your first booking." />
          ) : (
            <table className="stack w-full border-separate border-spacing-0 text-[13px]">
              <thead>
                <tr className="text-left text-[11px] font-semibold tracking-wide text-ink-2 uppercase">
                  <th scope="col" className="border-b border-line bg-subtle px-3 py-2.5" style={{ width: '15%' }}>Booking</th>
                  <th scope="col" className="border-b border-line bg-subtle px-3 py-2.5" style={{ width: '32%' }}>Court</th>
                  <th scope="col" className="border-b border-line bg-subtle px-3 py-2.5" style={{ width: '22%' }}>Date &amp; time</th>
                  <th scope="col" className="border-b border-line bg-subtle px-3 py-2.5 text-right" style={{ width: '12%' }}>Amount</th>
                  <th scope="col" className="border-b border-line bg-subtle px-3 py-2.5" style={{ width: '19%' }}>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((b) => {
                  const on = b.id === selectedId;
                  return (
                    <tr
                      key={b.id}
                      onClick={() => setSelectedId(b.id)}
                      onKeyDown={(e) => e.key === 'Enter' && setSelectedId(b.id)}
                      tabIndex={0}
                      aria-selected={on}
                      className={`cursor-pointer ${on ? 'bg-primary-subtle' : 'hover:bg-subtle'}`}
                    >
                      <td data-label="Booking" className={`tnum border-b border-line px-3 py-3 font-semibold ${on ? 'shadow-[inset_3px_0_0_var(--color-primary)]' : ''}`}>{b.ref}</td>
                      <td data-label="Court" className="border-b border-line px-3 py-3">
                        <div className="font-semibold">{b.facilityName} · {b.courtName}</div>
                        <div className="text-xs text-ink-2">{SPORT_LABEL[b.sport]}</div>
                      </td>
                      <td data-label="Date & time" className="tnum border-b border-line px-3 py-3">
                        <div className="font-medium">{fmtDay(b.start)}</div>
                        <div className="text-xs text-ink-2">
                          {fmtTime(b.start)}–{fmtTime(b.end)}
                        </div>
                      </td>
                      <td data-label="Amount" className="tnum border-b border-line px-3 py-3 text-right font-medium">{fmtMvr(b.priceMvr)}</td>
                      <td data-label="Status" className="border-b border-line px-3 py-3">
                        <StatusBadge status={b.status} label={b.status === 'CHECKED_IN' && b.checkedInAt ? `Checked in ${fmtTime(b.checkedInAt)}` : undefined} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </Card>
      </section>

      {selected && (
        <aside aria-label="Booking details" className="flex w-full max-w-[380px] flex-[1_1_320px] flex-col rounded-[10px] border border-line bg-card shadow-[0_4px_12px_-2px_rgba(15,23,42,0.08)]">
          <div className="flex items-center gap-2 border-b border-line px-4 py-3.5">
            <h2 className="tnum flex-1 text-base font-semibold">{selected.ref}</h2>
            <StatusBadge status={selected.status} />
            <button onClick={() => setSelectedId(null)} aria-label="Close details" className="flex size-8 items-center justify-center rounded-md hover:bg-canvas">
              <Icon name="x" size={16} />
            </button>
          </div>
          <div className="flex flex-col gap-3.5 p-4">
            {selected.source === 'WAITLIST' && <span className="self-start rounded bg-teal-subtle px-2 py-0.5 text-xs font-medium text-teal">Claimed from waitlist</span>}
            <div>
              <p className="text-[15px] font-semibold">
                {selected.facilityName} · {selected.courtName}
              </p>
              <p className="text-[13px] text-ink-2">{SPORT_LABEL[selected.sport]}</p>
            </div>
            <dl className="tnum grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-[13px]">
              <dt className="text-ink-2">Date</dt>
              <dd className="text-right font-medium">{fmtDateLong(selected.start)}</dd>
              <dt className="text-ink-2">Time</dt>
              <dd className="text-right font-medium">
                {fmtTime(selected.start)}–{fmtTime(selected.end)}
              </dd>
              <dt className="text-ink-2">Amount</dt>
              <dd className="text-right font-semibold">{fmtMvr(selected.priceMvr)}</dd>
            </dl>
            {selected.status === 'CONFIRMED' && (
              <Button variant="primary" size="lg" onClick={() => {
                setPassAuto(false);
                setPass(selected);
              }}>
                <Icon name="qr" size={18} />
                Show QR pass
              </Button>
            )}
            <div className="grid grid-cols-2 gap-2">
              <a
                href={`/api/bookings/${selected.id}/ics`}
                onClick={async (e) => {
                  e.preventDefault();
                  if (!(await downloadIcs(selected.id, selected.ref))) toast({ kind: 'info', title: 'Download blocked here', body: 'This viewer doesn’t allow downloads. Use Google Calendar instead.' });
                }}
                className="flex min-h-10 items-center justify-center gap-1.5 rounded-md border border-line-strong text-[13px] font-medium hover:bg-subtle">
                <Icon name="download" size={14} />
                Download .ics
              </a>
              <a href={links?.google ?? '#'} title="Opens Google Calendar in your browser (needs an internet connection)" target="_blank" rel="noopener noreferrer" className="flex min-h-10 items-center justify-center gap-1.5 rounded-md border border-line-strong text-[13px] font-medium hover:bg-subtle">
                <Icon name="external" size={14} />
                Google Calendar
              </a>
            </div>
            {selected.status === 'CONFIRMED' && new Date(selected.start).getTime() > now && (
              <>
                <div className="h-px bg-line" />
                <p className="text-xs text-ink-2">Cancelling releases the slot to the waitlist straight away.</p>
                <Button variant="danger" onClick={() => cancel(selected)}>
                  Cancel booking
                </Button>
              </>
            )}
          </div>
        </aside>
      )}
      <QrPassModal booking={pass} auto={passAuto} onClose={() => setPass(null)} />
    </div>
  );
}

export default function BookingsPage() {
  return (
    <Suspense>
      <BookingsInner />
    </Suspense>
  );
}
