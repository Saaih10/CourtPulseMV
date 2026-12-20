
import Link from '@/components/link';
import { useRouter } from '@/lib/navigation';
import { Fragment, useEffect, useState } from 'react';
import useSWR, { useSWRConfig } from 'swr';
import { Icon } from '@/components/icons';
import { useStream, useToast } from '@/components/providers';
import { Button, Card, Empty, LoadError, Segmented, Skeleton, StatusBadge } from '@/components/ui';
import { api, ApiError, idem } from '@/lib/api';
import { fmtDay, fmtTime } from '@/lib/format';
import { secondsLeft, useClock } from '@/lib/clock';
import { HoldClock } from '@/components/hold-clock';
import type { Booking, WaitlistEntry } from '@/lib/types';
import { T } from '@/lib/i18n';

interface Step {
  at: string;
  kind: 'joined' | 'released' | 'offered' | 'declined' | 'expired' | 'claimed';
  mine: boolean;
  title: string;
  detail?: string;
}
const KIND: Record<Step['kind'], { dot: string; icon: 'users' | 'clock' | 'hourglass' | 'x' | 'check' | 'refresh'; label: string }> = {
  joined: { dot: 'bg-teal text-white', icon: 'users', label: 'Joined' },
  released: { dot: 'bg-ink-3 text-white', icon: 'refresh', label: 'Released' },
  offered: { dot: 'bg-hold text-ink', icon: 'hourglass', label: 'Offered' },
  declined: { dot: 'bg-ink-3 text-white', icon: 'x', label: 'Declined' },
  expired: { dot: 'bg-conflict text-white', icon: 'clock', label: 'Expired' },
  claimed: { dot: 'bg-primary text-white', icon: 'check', label: 'Claimed' },
};

/** How the queue moved for one slot: release, offer, no answer, next offer. Other players are never named. */
function QueueTimeline({ entryId }: { entryId: string }) {
  const { data } = useSWR<{ steps: Step[] }>(`/api/waitlist/${entryId}/timeline`, { refreshInterval: 3000 });
  if (!data) return <Skeleton className="h-16" />;
  if (data.steps.length === 0) return <p className="text-xs text-ink-2">Nothing has happened to this slot yet. When the holder cancels, each step of the queue appears here.</p>;
  return (
    <ol aria-label="How the queue moved" className="flex flex-col">
      {data.steps.map((st, i) => {
        const k = KIND[st.kind];
        return (
          <li key={`${st.at}-${i}`} className="relative flex gap-3 pb-3 last:pb-0">
            {i < data.steps.length - 1 && <span aria-hidden="true" className="absolute top-7 bottom-0 left-[13px] w-px bg-line-strong" />}
            <span className={`z-[1] flex size-[27px] shrink-0 items-center justify-center rounded-full ${k.dot}`}>
              <Icon name={k.icon} size={14} />
            </span>
            <div className="flex min-w-0 flex-col text-[13px]">
              <span className="flex flex-wrap items-center gap-x-2">
                <strong className={st.mine ? 'text-primary' : 'font-semibold'}>{st.title}</strong>
                <span className="tnum text-[11px] text-ink-2">{new Date(st.at).toLocaleTimeString('en-GB', { timeZone: 'Indian/Maldives' })}</span>
                <span className="sr-only">{k.label}</span>
              </span>
              {st.detail && <span className="text-xs text-ink-2">{st.detail}</span>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

interface Prefs {
  flexMinutes: 0 | 15 | 30 | 60;
  anyCourtInFacility: boolean;
  maxPriceMvr: number | null;
}
const DEFAULT_PREFS: Prefs = { flexMinutes: 15, anyCourtInFacility: true, maxPriceMvr: null };

function OfferBanner({ entry, onDone }: { entry: WaitlistEntry; onDone: () => void }) {
  const router = useRouter();
  const { mutate } = useSWRConfig();
  const toast = useToast();
  const now = useClock();
  const [busy, setBusy] = useState(false);
  const left = secondsLeft(entry.offerExpiresAt!, now);
  const start = entry.offeredStart ?? entry.start;

  const claim = async () => {
    setBusy(true);
    try {
      const { booking } = await api<{ booking: Booking }>(`/api/waitlist/${entry.id}/claim`, { method: 'POST', headers: idem(`claim-${entry.id}`) });
      toast({ kind: 'success', title: 'Slot claimed', body: 'Your booking is confirmed. Here is your QR pass.' });
      await Promise.all([mutate('/api/bookings'), mutate('/api/waitlist')]);
      router.push(`/bookings?pass=${booking.id}`);
    } catch (err) {
      toast({ kind: 'error', title: 'Could not claim', body: (err as ApiError).message });
      onDone();
    } finally {
      setBusy(false);
    }
  };
  const decline = async () => {
    setBusy(true);
    try {
      await api(`/api/waitlist/${entry.id}/decline`, { method: 'POST' });
      toast({ kind: 'info', title: 'Offer declined', body: 'It has been passed to the next player.' });
    } finally {
      setBusy(false);
      onDone();
    }
  };

  return (
    <section aria-label="Slot offer" className="flex flex-wrap items-center gap-5 rounded-xl border-[1.5px] border-hold bg-hold-subtle px-5 py-4 shadow-[0_4px_12px_-2px_rgba(146,64,14,0.12)]">
      <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-hold text-ink">
        <Icon name="hourglass" size={22} />
      </span>
      <div className="flex min-w-[260px] flex-[1_1_320px] flex-col gap-1">
        <span className="text-[11px] font-semibold tracking-wide text-hold-text uppercase">A cancelled slot opened for you</span>
        <span className="text-lg leading-6 font-semibold">
          {entry.facilityName} · {entry.courtName}
        </span>
        <span className="tnum text-sm text-ink-2">
          {fmtDay(start)} · {fmtTime(start)}–{fmtTime(new Date(new Date(start).getTime() + (new Date(entry.end).getTime() - new Date(entry.start).getTime())).toISOString())} · you were #1 in the queue
        </span>
      </div>
      <div className="flex w-[240px] flex-col gap-1.5">
        <HoldClock expiresAt={entry.offerExpiresAt!} variant="big" />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          title="Demo only: skips the 15-minute wait so you can watch the offer pass to the next player"
          onClick={async () => {
            setBusy(true);
            try {
              await api('/api/demo/skip-hold', { method: 'POST', json: { bookingId: entry.offeredBookingId } });
              toast({ kind: 'info', title: 'Hold expired (demo)', body: 'The offer passed to the next player. See “How it moved”.' });
            } finally {
              setBusy(false);
              onDone();
            }
          }}
        >
          <Icon name="clock" size={16} />
          Skip the wait (demo)
        </Button>
        <Button size="lg" onClick={decline} disabled={busy}>
          Decline
        </Button>
        <Button variant="primary" size="lg" onClick={claim} disabled={busy || left === 0}>
          Claim slot
        </Button>
      </div>
    </section>
  );
}

export default function WaitlistsPage() {
  const stream = useStream();
  const toast = useToast();
  const { data, error, mutate } = useSWR<{ entries: WaitlistEntry[] }>('/api/waitlist', { refreshInterval: stream.status === 'live' ? 0 : 10000 });
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS);
  const [saved, setSaved] = useState(false);
  const [tab, setTab] = useState<'active' | 'history'>('active');
  const [openId, setOpenId] = useState<string | null>(null);
  const [editPrefs, setEditPrefs] = useState(false);

  useEffect(() => {
    const raw = localStorage.getItem('cp:waitlist-prefs');
    if (raw) setPrefs({ ...DEFAULT_PREFS, ...JSON.parse(raw) });
  }, []);
  useEffect(() => stream.onUser(() => void mutate()), [stream, mutate]);

  const offers = data?.entries.filter((e) => e.status === 'OFFERED' && e.offerExpiresAt && new Date(e.offerExpiresAt).getTime() > Date.now()) ?? [];
  const active = data?.entries.filter((e) => e.status === 'WAITING' || e.status === 'OFFERED') ?? [];
  const history = data?.entries.filter((e) => e.status !== 'WAITING' && e.status !== 'OFFERED') ?? [];
  const rows = tab === 'active' ? active : history;
  const firstOffer = offers[0]?.id;
  useEffect(() => {
    if (firstOffer) setOpenId((o) => o ?? firstOffer);
  }, [firstOffer]);

  const leave = async (id: string) => {
    try {
      await api(`/api/waitlist/${id}`, { method: 'DELETE' });
      void mutate();
    } catch (err) {
      toast({ kind: 'error', title: 'Could not leave', body: (err as ApiError).message });
    }
  };
  const save = () => {
    localStorage.setItem('cp:waitlist-prefs', JSON.stringify(prefs));
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex-1">
          <h1 className="text-[22px] leading-7 font-semibold tracking-tight"><T>Waitlists & slot holds</T></h1>
          <p className="tnum mt-0.5 text-[13px] text-ink-2">
            {active.length} active · {offers.length} offer{offers.length === 1 ? '' : 's'} waiting for you
          </p>
        </div>
        <Link href="/" className="flex min-h-10 items-center rounded-md border border-line-strong bg-card px-3.5 text-sm font-medium hover:bg-subtle">
          Find another slot
        </Link>
      </div>

      {offers.map((o) => (
        <OfferBanner key={o.id} entry={o} onDone={() => void mutate()} />
      ))}

      <p className="text-[13px] text-ink-2">
        If a slot opens for you, you get 15 minutes to claim it. If you don’t, it passes to the next player.{' '}
        <details className="inline">
          <summary className="inline cursor-pointer font-medium text-teal hover:underline">How it works</summary>
          <ol className="mt-2 list-decimal space-y-1 pl-5">
            <li>Someone cancels a slot you are waiting for.</li>
            <li>The player at the front of the queue gets a 15-minute hold.</li>
            <li>They claim it and get a QR pass, or it passes to the next player.</li>
          </ol>
        </details>
      </p>

      <div className="flex flex-wrap items-start gap-4">
        <Card className="min-w-0 flex-[999_1_600px]">
          <div className="flex items-center gap-4 border-b border-line px-4 py-3">
            <h2 className="flex-1 text-base font-semibold"><T>Your queue</T></h2>
            <Segmented size="sm" label="Show" value={tab} onChange={setTab} options={[{ value: 'active', label: `Active ${active.length}` }, { value: 'history', label: 'History' }]} />
          </div>
          <div className="overflow-x-auto">
            {error && !data ? (
              <LoadError what="your waitlists" onRetry={() => void mutate()} />
            ) : !data ? (
              <Skeleton className="m-4 h-40" />
            ) : rows.length === 0 ? (
              <Empty
                title={tab === 'active' ? "You're not waiting for any slot" : 'No history yet'}
                body="When a slot you want is full, you can join its waitlist. If it opens, you get 15 minutes to claim it."
                action={<Link href="/" className="inline-flex min-h-10 items-center rounded-md bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-hover">Browse full slots</Link>}
              />
            ) : (
              <table className="stack w-full border-separate border-spacing-0 text-[13px]">
                <thead>
                  <tr className="text-left text-[11px] font-semibold tracking-wide text-ink-2 uppercase">
                    <th scope="col" className="border-b border-line bg-subtle px-3 py-2.5" style={{ width: '18%' }}>Position</th>
                    <th scope="col" className="border-b border-line bg-subtle px-3 py-2.5" style={{ width: '42%' }}>Court &amp; slot</th>
                    <th scope="col" className="border-b border-line bg-subtle px-3 py-2.5" style={{ width: '22%' }}>Status</th>
                    <th scope="col" className="border-b border-line bg-subtle px-3 py-2.5 text-right" style={{ width: '18%' }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((e) => {
                    const offered = e.status === 'OFFERED';
                    const fill = e.position && e.queueLength ? ((e.queueLength - e.position + 1) / e.queueLength) * 100 : offered ? 100 : 0;
                    return (
                      <Fragment key={e.id}>
                      <tr className={offered ? 'bg-hold-subtle' : ''}>
                        <td data-label="Position" className="border-b border-line px-3 py-3">
                          <div className="tnum flex flex-col gap-1">
                            <span className="text-[15px] font-semibold">
                              {offered ? '#1' : e.position ? `#${e.position}` : '—'} {e.queueLength > 0 && <span className="text-xs font-medium text-ink-2">of {e.queueLength}</span>}
                            </span>
                            <span className="h-1 w-[72px] rounded-full bg-line" aria-hidden="true">
                              <span className={`block h-1 rounded-full ${offered ? 'bg-hold' : 'bg-teal-accent'}`} style={{ width: `${fill}%` }} />
                            </span>
                          </div>
                        </td>
                        <td data-label="Court & slot" className="border-b border-line px-3 py-3">
                          <div className="font-semibold">
                            {e.facilityName} · {e.courtName}
                          </div>
                          <div className="tnum text-xs text-ink-2">
                            {fmtDay(e.start)} · {fmtTime(e.start)}–{fmtTime(e.end)} · accepts ±{e.flexMinutes} min
                          </div>
                        </td>
                        <td data-label="Status" className="border-b border-line px-3 py-3">
                          <StatusBadge status={e.status} label={offered && e.offerExpiresAt ? <HoldClock expiresAt={e.offerExpiresAt} variant="badge" /> : undefined} />
                        </td>
                        <td data-label="Action" className="border-b border-line px-3 py-3 text-right">
                          <div className="flex flex-col items-end gap-1">
                            <button onClick={() => setOpenId(openId === e.id ? null : e.id)} aria-expanded={openId === e.id} className="text-[13px] font-medium text-teal hover:underline">
                              {openId === e.id ? 'Hide' : 'How it moved'}
                            </button>
                            {e.status === 'WAITING' && (
                              <button onClick={() => leave(e.id)} className="text-[13px] font-medium text-ink-2 hover:text-conflict-text">
                                Leave
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                      {openId === e.id && (
                        <tr>
                          <td colSpan={4} className="border-b border-line bg-subtle px-4 py-3">
                            <p className="tnum mb-3 text-xs text-ink-2">
                              Your priority: <strong className="text-ink">{e.priorityScore.toFixed(1)} pts</strong> (waiting {e.priorityBreakdown.wait} + show-up record {e.priorityBreakdown.reliability}
                              {e.priorityBreakdown.noShowPenalty ? ` − no-show penalty ${e.priorityBreakdown.noShowPenalty}` : ''} + how often you play here). Ties go to whoever joined first.
                            </p>
                            <h3 className="mb-2 text-[11px] font-semibold tracking-wide text-ink-2 uppercase">How the queue moved for this slot</h3>
                            <QueueTimeline entryId={e.id} />
                          </td>
                        </tr>
                      )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </Card>

        <Card className="flex w-full max-w-[360px] flex-[1_1_300px] flex-col gap-3 p-4">
          <div className="flex items-start gap-3">
            <div className="flex-1">
              <h2 className="text-base font-semibold"><T>When a slot opens</T></h2>
              <p className="mt-0.5 text-[13px] text-ink-2">
                I’ll accept slots within ±{prefs.flexMinutes} min{prefs.anyCourtInFacility ? ', on any court at the same facility' : ', on the same court only'}
                {prefs.maxPriceMvr ? `, up to MVR ${prefs.maxPriceMvr}` : ''}.
              </p>
            </div>
            <button onClick={() => setEditPrefs((v) => !v)} aria-expanded={editPrefs} className="min-h-10 px-2 text-[13px] font-medium text-teal hover:underline">
              {editPrefs ? 'Close' : 'Edit'}
            </button>
          </div>
          {editPrefs && (
            <>
              <div className="flex flex-col gap-2">
                <span className="text-[13px] font-semibold">How far from my time?</span>
                <Segmented
                  label="Buffer window"
                  value={prefs.flexMinutes}
                  onChange={(v) => setPrefs({ ...prefs, flexMinutes: v })}
                  options={[
                    { value: 0, label: 'Exact' },
                    { value: 15, label: '±15m' },
                    { value: 30, label: '±30m' },
                    { value: 60, label: '±60m' },
                  ]}
                />
              </div>
              <label className="flex items-center gap-2 text-[13px]">
                <input type="checkbox" checked={prefs.anyCourtInFacility} onChange={(e) => setPrefs({ ...prefs, anyCourtInFacility: e.target.checked })} className="size-4 accent-primary" />
                Other courts at the same facility
              </label>
              <label className="flex flex-col gap-1.5 text-[13px] font-semibold">
                Most I’ll pay per slot
                <span className="flex h-10 items-center gap-1.5 rounded-md border border-line-strong px-2.5 font-normal">
                  <span className="text-ink-2">MVR</span>
                  <input
                    inputMode="numeric"
                    value={prefs.maxPriceMvr ?? ''}
                    placeholder="No limit"
                    onChange={(e) => setPrefs({ ...prefs, maxPriceMvr: e.target.value ? Number(e.target.value.replace(/\D/g, '')) : null })}
                    className="tnum w-full outline-none"
                  />
                </span>
              </label>
              <Button variant="primary" onClick={() => { save(); setEditPrefs(false); }}>
                {saved ? 'Saved' : 'Save'}
              </Button>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
