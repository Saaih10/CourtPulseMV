
import Link from '@/components/link';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from '@/lib/navigation';
import { navigate } from '@/lib/router';
import useSWR from 'swr';
import { Icon, type IconName } from '@/components/icons';
import { useToast } from '@/components/providers';
import { ChartLegend, TimeChart } from '@/components/charts';
import { Button, Card, Empty, Modal, Segmented, Skeleton, StatusBadge } from '@/components/ui';
import { FacilitiesCourts } from '@/components/catalog';
import { CheckinAudit } from '@/components/checkin-audit';
import { api, ApiError } from '@/lib/api';
import { downloadText } from '@/lib/download';
import { DOW, fmtMvr } from '@/lib/format';
import type { Me } from '@/lib/types';
import { T } from '@/lib/i18n';

interface Kpis {
  occupancyPct: number;
  occupancyDeltaPts: number;
  bookingsToday: number;
  bookingsTodayVsAvg: number;
  conflictsBlocked7d: number;
  doubleBookingPairs: number;
  doubleBookingRatePct: number;
  noShowRatePct: number;
  noShowDeltaPts: number;
  backfill?: { cancelled: number; offered: number; recovered: number; recoveredPct: number };
}
interface Cell {
  dow: number;
  hour: number;
  label: string;
  closed: boolean;
  utilizationPct: number | null;
  bookings: number;
  cancellations: number;
  noShows: number;
}
interface Heatmap {
  weeks: number;
  hours: { from: number; to: number };
  courts: number;
  cells: Cell[];
}
interface CellDetail {
  waitlistDemand: number;
  courts: { courtId: string; courtName: string; bookings: number; utilizationPct: number; cancellationRatePct: number; noShowRatePct: number; avgLeadHours: number }[];
}
interface Forecast {
  model: string;
  metrics: { mae: number; rmse: number; mape?: number; candidates?: Record<string, { mae: number; rmse: number }>; validation?: string };
  daily: { date: string; yhat: number; lo: number; hi: number }[];
  history: { date: string; actual: number }[];
  backtest?: { folds: number; foldDays: number; dates: string[]; actual: number[]; predictions: Record<string, number[]> };
  createdAt?: string;
}
interface PricingRec {
  id: string;
  courtName: string;
  facilityName: string;
  sport: string;
  dayOfWeek: number;
  window: string;
  currentRateMvr: number;
  suggestedRateMvr: number;
  expectedLiftPct: number;
  utilizationPct: number;
  confidence: 'LOW' | 'MEDIUM' | 'HIGH';
  rationale: string;
  status: string;
}

const PRAYER_DOTS = 'radial-gradient(#A5B4FC 1px, transparent 1px)';
const HOT_STRIPES = 'repeating-linear-gradient(135deg, rgba(255,255,255,0.28) 0 3px, transparent 3px 7px)';
const SCALE = ['#F0FDFA', '#CCFBF1', '#5EEAD4', '#14B8A6', '#0F766E', '#134E4A'];
const step = (v: number) => Math.min(5, Math.floor(v / 17));

function Kpi({ label, value, delta, good, icon }: { label: string; value: string; delta: string; good: boolean | null; icon: IconName }) {
  return (
    <Card className="flex flex-col gap-1.5 p-4">
      <div className="flex items-center gap-2 text-xs font-medium text-ink-2">
        <span className="flex-1">{label}</span>
        <Icon name={icon} size={16} className="text-ink-3" />
      </div>
      <span className="tnum text-[32px] leading-[38px] font-semibold tracking-tight">{value}</span>
      <span className={`tnum text-xs font-medium ${good === null ? 'text-teal' : good ? 'text-primary' : 'text-conflict-text'}`}>{delta}</span>
    </Card>
  );
}

const MODEL_COLOR: Record<string, string> = { lag_blend: '#0F766E', seasonal_naive: '#B45309' };
const MODEL_LABEL: Record<string, string> = { lag_blend: 'Lag blend', seasonal_naive: 'Seasonal naive' };

/** Shows why a model was chosen: each candidate's out-of-sample predictions against what actually happened. */
function BacktestCard({ fc }: { fc: Forecast }) {
  const bt = fc.backtest!;
  const names = Object.keys(bt.predictions);
  const cand = fc.metrics.candidates ?? {};
  const worst = Math.max(...names.map((k) => cand[k]?.mae ?? 0), 0.01);
  const dividers = Array.from({ length: bt.folds - 1 }, (_, i) => (i + 1) * bt.foldDays);
  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex-1">
          <h2 className="text-base font-semibold"><T>How the forecast was checked</T></h2>
          <p className="mt-0.5 text-xs text-ink-2">
            Rolling-origin backtest: for each of the last {bt.folds} weeks, each model predicted that week using only the data before it. The dotted rules mark where one test week ends and the next begins.
          </p>
        </div>
        <span className="rounded-full bg-primary-subtle px-2.5 py-0.5 text-xs font-medium text-primary">Chosen: {MODEL_LABEL[fc.model] ?? fc.model}</span>
      </div>
      <div className="flex flex-wrap items-stretch gap-4">
        <div className="flex min-w-0 flex-[999_1_480px] flex-col gap-2">
          <TimeChart
            labels={bt.dates}
            dividers={dividers}
            height={220}
            ariaLabel="Backtest chart: actual occupancy against each model's predictions for the last 28 days. Use the left and right arrow keys to read each day."
            series={[
              { name: 'Actual', color: '#0F172A', values: bt.actual, width: 2.25 },
              ...names.map((k) => ({ name: MODEL_LABEL[k] ?? k, color: MODEL_COLOR[k] ?? '#64748B', values: bt.predictions[k]!, dash: k === fc.model ? '5 4' : '1.5 3.5', width: k === fc.model ? 2 : 1.75 })),
            ]}
          />
          <ChartLegend items={[{ name: 'Actual', color: '#0F172A' }, ...names.map((k) => ({ name: `${MODEL_LABEL[k] ?? k}${k === fc.model ? ' (chosen)' : ''}`, color: MODEL_COLOR[k] ?? '#64748B', dash: true }))]} />
        </div>
        <div className="flex w-full max-w-[300px] flex-[1_1_220px] flex-col gap-3">
          <h3 className="text-[13px] font-semibold">Average miss (MAE, lower is better)</h3>
          {names
            .sort((a, b) => (cand[a]?.mae ?? 0) - (cand[b]?.mae ?? 0))
            .map((k) => (
              <div key={k} className="flex flex-col gap-1">
                <div className="flex items-baseline justify-between text-xs">
                  <span className={k === fc.model ? 'font-semibold' : 'text-ink-2'}>{MODEL_LABEL[k] ?? k}</span>
                  <span className="tnum font-semibold">{(cand[k]?.mae ?? 0).toFixed(2)} pts</span>
                </div>
                <div className="h-2.5 rounded-full bg-canvas" role="img" aria-label={`${MODEL_LABEL[k] ?? k} MAE ${(cand[k]?.mae ?? 0).toFixed(2)} percentage points`}>
                  <div className="h-full rounded-full" style={{ width: `${Math.max(4, ((cand[k]?.mae ?? 0) / worst) * 100)}%`, background: MODEL_COLOR[k] ?? '#64748B' }} />
                </div>
              </div>
            ))}
          <p className="text-xs text-ink-2">The model with the smaller average miss is used for the forecast above. It is re-checked every time you press Re-run.</p>
        </div>
      </div>
    </Card>
  );
}

const signed = (n: number, unit = '') => `${n > 0 ? '▲ ' : n < 0 ? '▼ ' : ''}${Math.abs(n)}${unit}`;

type Tab = 'overview' | 'forecast' | 'pricing' | 'checkin' | 'catalog';
const TABS: { id: Tab; label: string; short: string }[] = [
  { id: 'overview', label: 'Overview', short: 'Overview' },
  { id: 'forecast', label: 'Forecast', short: 'Forecast' },
  { id: 'pricing', label: 'Pricing suggestions', short: 'Pricing' },
  { id: 'checkin', label: 'Check-in & audit', short: 'Check-in' },
  { id: 'catalog', label: 'Facilities & courts', short: 'Courts' },
];

export default function AdminPage() {
  const toast = useToast();
  const { data: me } = useSWR<{ user: Me }>('/api/auth/me');
  const { data: fac } = useSWR<{ facilities: { id: string; name: string; courts: number }[] }>('/api/admin/facilities');
  const [facilityId, setFacilityId] = useState<string>('');
  useEffect(() => {
    if (!facilityId && fac?.facilities[0]) setFacilityId(fac.facilities[0].id);
  }, [fac, facilityId]);
  const fq = facilityId ? `facilityId=${facilityId}` : '';
  const [weeks, setWeeks] = useState(8);
  const [horizon, setHorizon] = useState(14);
  const [hover, setHover] = useState<Cell | null>(null);
  const [cell, setCell] = useState<{ dow: number; hour: number } | null>(null);
  const sp = useSearchParams();
  const [tab, setTabState] = useState<Tab>('overview');
  const setTab = (t: Tab) => {
    setTabState(t);
    navigate(`/admin?tab=${t}`, true);
  };
  useEffect(() => {
    const t = sp.get('tab') as Tab | null;
    if (t && TABS.some((x) => x.id === t)) setTabState(t);
  }, [sp]);

  const kpis = useSWR<Kpis>(facilityId ? `/api/admin/kpis?${fq}` : null, { refreshInterval: 30000 });
  const heat = useSWR<Heatmap>(facilityId ? `/api/admin/heatmap?${fq}&weeks=${weeks}` : null);
  const detail = useSWR<CellDetail>(facilityId && cell ? `/api/admin/heatmap/cell?${fq}&weeks=${weeks}&dow=${cell.dow}&hour=${cell.hour}` : null);
  const fc = useSWR<Forecast>(facilityId ? `/api/admin/forecast?${fq}&horizon=${horizon}` : null, { shouldRetryOnError: false });
  const pricing = useSWR<{ recommendations: PricingRec[] }>(facilityId ? `/api/admin/pricing?${fq}&status=ALL` : null);
  const [busy, setBusy] = useState<string | null>(null);

  const grid = useMemo(() => {
    if (!heat.data) return null;
    const hours = [];
    for (let h = heat.data.hours.from; h <= heat.data.hours.to; h++) hours.push(h);
    const map = new Map(heat.data.cells.map((c) => [`${c.dow}:${c.hour}`, c]));
    return { hours, map };
  }, [heat.data]);

  const chart = useMemo(() => {
    if (!fc.data) return null;
    const h = fc.data.history;
    const d = fc.data.daily;
    const labels = [...h.map((x) => x.date), ...d.map((x) => x.date)];
    const pad = (k: number) => Array<null>(k).fill(null);
    return {
      labels,
      today: h.length,
      actual: [...h.map((x) => x.actual), ...pad(d.length)],
      forecast: [...pad(h.length - 1), h[h.length - 1]?.actual ?? null, ...d.map((x) => x.yhat)].slice(0, labels.length),
      lo: [...pad(h.length), ...d.map((x) => x.lo)],
      hi: [...pad(h.length), ...d.map((x) => x.hi)],
    };
  }, [fc.data]);

  const decide = async (id: string, action: 'approve' | 'dismiss') => {
    setBusy(id);
    try {
      await api(`/api/admin/pricing/${id}/${action}`, { method: 'POST' });
      toast({ kind: action === 'approve' ? 'success' : 'info', title: action === 'approve' ? 'New rate approved' : 'Recommendation dismissed', body: action === 'approve' ? 'It applies to new bookings only and is logged in the audit trail.' : undefined });
      void pricing.mutate();
    } catch (err) {
      toast({ kind: 'error', title: 'Could not update', body: (err as ApiError).message });
    } finally {
      setBusy(null);
    }
  };
  const generate = async () => {
    setBusy('generate');
    try {
      const r = await api<{ created: number }>('/api/admin/pricing/generate', { method: 'POST', json: { facilityId } });
      toast({ kind: 'success', title: `${r.created} new suggestions`, body: 'Review each one; nothing changes until you approve it.' });
      void pricing.mutate();
    } catch (err) {
      toast({ kind: 'error', title: 'Could not generate', body: (err as ApiError).message });
    } finally {
      setBusy(null);
    }
  };
  const rerun = async () => {
    setBusy('forecast');
    try {
      const r = await api<Forecast>('/api/admin/forecast/run', { method: 'POST', json: { facilityId, horizon } });
      void fc.mutate(r, { revalidate: false });
    } catch (err) {
      toast({ kind: 'error', title: 'Forecast failed', body: (err as ApiError).message });
    } finally {
      setBusy(null);
    }
  };

  if (me && me.user.role === 'USER') return <Empty title="Facility admins only" body="Ask a super admin for access to a facility." />;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex-1">
          <h1 className="text-[22px] leading-7 font-semibold tracking-tight"><T>Operations hub</T></h1>
          <p className="mt-0.5 text-[13px] text-ink-2">{me?.user.region ? `Occupancy, demand and pricing for the ${me.user.region === 'MALE' ? 'Malé' : 'Hulhumalé'} facilities you manage.` : 'Occupancy, demand and pricing for every facility.'} Live data, refreshed every 30 seconds.</p>
        </div>
        <label className="flex h-10 items-center gap-1.5 rounded-md border border-line-strong bg-card px-2.5 text-[13px] text-ink-2">
          Facility
          <select value={facilityId} onChange={(e) => setFacilityId(e.target.value)} className="bg-transparent font-medium text-ink outline-none">
            {fac?.facilities.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
        <Button
          onClick={async () => {
            const ok = await downloadText(`/api/admin/bookings.csv?facilityId=${encodeURIComponent(facilityId)}`, `bookings-${facilityId || 'all'}-${new Date().toISOString().slice(0, 10)}.csv`, 'text/csv');
            toast(ok ? { kind: 'success', title: 'Bookings report downloaded', body: 'CSV of the last 30 days and the next 14, for this facility.' } : { kind: 'error', title: 'Could not download the report', body: 'Your browser may block downloads in this view.' });
          }}
        >
          <Icon name="download" size={15} /> Export bookings (CSV)
        </Button>
      </div>

      <div role="tablist" aria-label="Operations sections" className="grid grid-cols-5 gap-0.5 border-b border-line sm:flex sm:gap-1">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`panel-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            onClick={() => setTab(t.id)}
            onKeyDown={(e) => {
              const i = TABS.findIndex((x) => x.id === tab);
              const n = e.key === 'ArrowRight' ? (i + 1) % TABS.length : e.key === 'ArrowLeft' ? (i + TABS.length - 1) % TABS.length : -1;
              if (n < 0) return;
              e.preventDefault();
              setTab(TABS[n]!.id);
              document.getElementById(`tab-${TABS[n]!.id}`)?.focus();
            }}
            className={`-mb-px h-11 border-b-2 px-1 text-[13px] font-semibold whitespace-nowrap sm:shrink-0 sm:px-4 sm:text-sm ${tab === t.id ? 'border-primary text-primary' : 'border-transparent text-ink-2 hover:text-ink'}`}
          >
            <span className="sm:hidden">{t.short}</span>
            <span className="hidden sm:inline">{t.label}</span>
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div role="tabpanel" id="panel-overview" aria-labelledby="tab-overview" className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-5">
        {kpis.data ? (
          <>
            <Kpi label="Occupancy (7 days)" value={`${kpis.data.occupancyPct}%`} delta={`${signed(kpis.data.occupancyDeltaPts, ' pts')} vs previous week`} good={kpis.data.occupancyDeltaPts >= 0} icon="chart" />
            <Kpi label="Bookings today" value={`${kpis.data.bookingsToday}`} delta={`${signed(kpis.data.bookingsTodayVsAvg)} vs same weekday average`} good={kpis.data.bookingsTodayVsAvg >= 0} icon="calendarCheck" />
            <Kpi label="Blocked overlaps (7 days)" value={`${kpis.data.conflictsBlocked7d}`} delta={`Double-booking rate ${kpis.data.doubleBookingRatePct.toFixed(1)}%`} good={kpis.data.doubleBookingPairs === 0} icon="shield" />
            <Kpi label="No-show rate (30 days)" value={`${kpis.data.noShowRatePct}%`} delta={`${signed(kpis.data.noShowDeltaPts, ' pts')} vs previous 30 days`} good={kpis.data.noShowDeltaPts <= 0} icon="userX" />
            {kpis.data.backfill && (
              <div className="col-span-2 xl:col-span-1">
                <Kpi label="Cancelled slots recovered (30 days)" value={`${kpis.data.backfill.recovered} of ${kpis.data.backfill.cancelled}`} delta={`${kpis.data.backfill.offered} offered to the waitlist`} good={kpis.data.backfill.recovered > 0 ? true : null} icon="hourglass" />
              </div>
            )}
          </>
        ) : (
          [0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-[120px]" />)
        )}
      </div>
        <Card className="relative flex min-w-0 flex-col gap-3 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex-1">
              <h2 className="text-base font-semibold"><T>Occupancy by day and hour</T></h2>
              <p className="mt-0.5 text-xs text-ink-2">Last {weeks} weeks, all courts. Hover for detail, click a cell to drill down.</p>
            </div>
            <Segmented size="sm" label="Weeks" value={weeks} onChange={setWeeks} options={[{ value: 4, label: '4 wk' }, { value: 8, label: '8 wk' }, { value: 12, label: '12 wk' }]} />
            <div className="tnum flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-ink-2">
              <span aria-hidden="true" className="flex items-center gap-1">
                0%
                {SCALE.map((c) => (
                  <span key={c} className="h-3 w-4 rounded-sm border border-line" style={{ background: c }} />
                ))}
                100%
              </span>
              <span className="flex items-center gap-1">
                <span aria-hidden="true" className="inline-block h-3 w-4 rounded-sm border border-line" style={{ background: SCALE[5], backgroundImage: HOT_STRIPES }} />
                Busy: 85% or more (striped)
              </span>
              <span className="flex items-center gap-1">
                <span aria-hidden="true" className="inline-block h-3 w-4 rounded-sm" style={{ background: '#E0E7FF', backgroundImage: PRAYER_DOTS, border: '1px dashed #6366F1' }} />
                Prayer closure (not 0% demand)
              </span>
              <span className="flex items-center gap-1">
                <span aria-hidden="true" className="inline-block h-3 w-4 rounded-sm border border-line" style={{ background: SCALE[1] }} />
                Quiet: 35% or less
              </span>
            </div>
          </div>
          {!grid ? (
            <Skeleton className="h-[260px]" />
          ) : (
            <div className="overflow-x-auto">
              <table
                style={{ minWidth: 84 + grid.hours.length * 46 }}
                className="tnum w-full border-separate border-spacing-[3px] text-[11px]"
                aria-label="Occupancy heat map. Use the arrow keys to move between cells, Enter to drill down."
                onKeyDown={(e) => {
                  const el = (e.target as HTMLElement).closest('button[data-cell]') as HTMLButtonElement | null;
                  if (!el) return;
                  const [r, c] = el.dataset.cell!.split(':').map(Number) as [number, number];
                  const dr = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
                  const dc = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
                  if (!dr && !dc && e.key !== 'Home' && e.key !== 'End') return;
                  e.preventDefault();
                  const root = e.currentTarget;
                  let rr = r, cc = c;
                  if (e.key === 'Home') cc = -1;
                  if (e.key === 'End') cc = grid.hours.length;
                  for (let k = 0; k < 40; k++) {
                    rr += dr; cc += dc || (e.key === 'Home' ? 1 : e.key === 'End' ? -1 : 0);
                    if (rr < 0 || rr > 6 || cc < 0 || cc > 40) break;
                    const next = root.querySelector<HTMLButtonElement>(`button[data-cell="${rr}:${cc}"]:not(:disabled)`);
                    if (next) { next.focus(); break; }
                    if (!dr && !dc && e.key !== 'Home' && e.key !== 'End') break;
                  }
                }}
              >
                <thead>
                  <tr>
                    <th scope="col" className="w-10" />
                    {grid.hours.map((h) => (
                      <th key={h} scope="col" className="font-normal text-ink-2">
                        {String(h).padStart(2, '0')}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {DOW.map((d, dow) => (
                    <tr key={d}>
                      <th scope="row" className="pr-1 text-left text-xs font-medium text-ink-2">
                        {d}
                      </th>
                      {grid.hours.map((h) => {
                        const c = grid.map.get(`${dow}:${h}`);
                        const v = c?.utilizationPct;
                        const on = cell?.dow === dow && cell.hour === h;
                        const s = v == null ? -1 : step(v);
                        return (
                          <td key={h} className="p-0">
                            <button
                              data-cell={`${dow}:${grid.hours.indexOf(h)}`}
                              tabIndex={(cell ? on : dow === 0 && h === grid.hours.find((x) => grid.map.get(`0:${x}`) && !grid.map.get(`0:${x}`)!.closed)) ? 0 : -1}
                              disabled={!c || c.closed}
                              onMouseEnter={() => c && setHover(c)}
                              onMouseLeave={() => setHover(null)}
                              onFocus={() => c && setHover(c)}
                              onBlur={() => setHover(null)}
                              onClick={() => setCell({ dow, hour: h })}
                              aria-label={`${d} ${h}:00, ${c?.closed ? 'closed for Friday prayers, not zero demand' : `${v ?? 0}% occupied, ${c?.bookings ?? 0} bookings`}`}
                              className={`h-10 w-full rounded-[3px] text-[10px] font-medium ${on ? 'outline-2 outline-offset-1 outline-ink' : ''} disabled:cursor-default`}
                              style={{ background: c?.closed ? '#E0E7FF' : SCALE[Math.max(0, s)], backgroundImage: c?.closed ? PRAYER_DOTS : !c?.closed && v != null && v >= 85 ? HOT_STRIPES : undefined, border: c?.closed ? '1px dashed #6366F1' : undefined, color: s >= 4 ? '#fff' : c?.closed ? '#3730A3' : '#0F172A' }}
                            >
                              {c?.closed ? 'Prayer' : Math.round(v ?? 0)}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {hover && (
            <div role="tooltip" className="tnum pointer-events-none absolute top-3 right-4 rounded-md bg-ink px-3 py-2 text-xs text-white shadow-lg">
              <strong className="font-semibold">
                {DOW[hover.dow]} {String(hover.hour).padStart(2, '0')}:00
              </strong>
              <br />
              {hover.closed ? 'Closed for Friday prayers (not 0% demand)' : `${hover.utilizationPct}% occupied · ${hover.bookings} bookings`}
              <br />
              <span className="text-line-strong">
                {hover.cancellations} cancellations · {hover.noShows} no-shows
              </span>
            </div>
          )}
          <p className="text-xs text-ink-2">Friday 11:30–13:30 is closed for prayers. Week starts Sunday; Friday–Saturday is the weekend.</p>
        </Card>
        </div>
      )}
      {tab === 'forecast' && (
        <div role="tabpanel" id="panel-forecast" aria-labelledby="tab-forecast" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-stretch gap-4">
        <Card className="flex min-w-0 flex-[999_1_640px] flex-col gap-2.5 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex-1">
              <h2 className="text-base font-semibold"><T>Demand forecast</T></h2>
              <p className="mt-0.5 text-xs text-ink-2">Daily occupancy · last 28 days actual, then forecast with 80% interval{fc.data?.createdAt ? <> · <span className="tnum font-medium text-ink">Updated {new Date(fc.data.createdAt).toLocaleTimeString('en-GB', { timeZone: 'Indian/Maldives', hour: '2-digit', minute: '2-digit' })} MVT</span></> : null}</p>
            </div>
            <Segmented size="sm" label="Horizon" value={horizon} onChange={setHorizon} options={[{ value: 7, label: '7 days' }, { value: 14, label: '14 days' }, { value: 30, label: '30 days' }]} />
            <Button size="sm" onClick={rerun} disabled={busy === 'forecast'}>
              <Icon name="refresh" size={14} />
              {busy === 'forecast' ? 'Running…' : 'Re-run'}
            </Button>
          </div>
          {fc.error ? (
            <Empty title="Forecast unavailable" body={(fc.error as ApiError).message} />
          ) : !fc.data ? (
            <Skeleton className="h-[260px]" />
          ) : (
            chart && (
              <>
                <TimeChart
                  labels={chart.labels}
                  markIndex={chart.today}
                  ariaLabel={`Demand forecast chart, model ${fc.data.model.replace('_', ' ')}. Use the left and right arrow keys to read each day.`}
                  series={[
                    { name: 'Actual', color: '#0F172A', values: chart.actual },
                    { name: 'Forecast', color: '#0F766E', values: chart.forecast, dash: '5 4' },
                  ]}
                  band={{ name: '80% interval', color: '#14B8A6', lo: chart.lo, hi: chart.hi }}
                />
                <ChartLegend items={[{ name: 'Actual', color: '#0F172A' }, { name: 'Forecast', color: '#0F766E', dash: true }, { name: '80% interval', color: '#14B8A6', band: true }]} />
              </>
            )
          )}
        </Card>
        <Card className="flex w-full max-w-[340px] flex-[1_1_280px] flex-col gap-3 p-4">
          <h2 className="text-base font-semibold"><T>Model accuracy</T></h2>
          {fc.data ? (
            <>
              <div className="tnum grid grid-cols-2 gap-2">
                {[
                  ['MAE', fc.data.metrics.mae.toFixed(2), 'pts'],
                  ['RMSE', fc.data.metrics.rmse.toFixed(2), 'pts'],
                  ['MAPE', fc.data.metrics.mape != null ? `${fc.data.metrics.mape.toFixed(1)}%` : '—', ''],
                  ['Model', fc.data.model.replace('_', ' '), ''],
                ].map(([k, v, u]) => (
                  <div key={k} className="rounded-md border border-line bg-subtle p-2.5">
                    <span className="block text-[11px] font-semibold tracking-wide text-ink-2 uppercase">{k}</span>
                    <span className="text-lg font-semibold capitalize">{v}</span> <span className="text-xs text-ink-2">{u}</span>
                  </div>
                ))}
              </div>
              {fc.data.metrics.candidates && (
                <table className="tnum w-full text-xs">
                  <thead>
                    <tr className="text-left text-[11px] text-ink-2">
                      <th scope="col" className="py-1 font-medium">Candidate</th>
                      <th scope="col" className="py-1 text-right font-medium">MAE</th>
                      <th scope="col" className="py-1 text-right font-medium">RMSE</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(fc.data.metrics.candidates).map(([k, m]) => (
                      <tr key={k} className={`border-t border-line ${k === fc.data!.model ? 'font-semibold' : ''}`}>
                        <td className="py-1">{k.replace('_', ' ')}</td>
                        <td className="py-1 text-right">{m.mae.toFixed(2)}</td>
                        <td className="py-1 text-right">{m.rmse.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <p className="text-xs text-ink-2">Errors are in occupancy percentage points, from a rolling-origin backtest (4 × 7-day folds). The best model is retrained nightly at 04:00.</p>
            </>
          ) : (
            <Skeleton className="h-40" />
          )}
        </Card>
      </div>
      {fc.data?.backtest && <BacktestCard fc={fc.data} />}
        </div>
      )}
      {tab === 'pricing' && (
        <div role="tabpanel" id="panel-pricing" aria-labelledby="tab-pricing" className="flex flex-col gap-4">
      <Card className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="flex-1 text-base font-semibold"><T>Dynamic pricing recommendations</T></h2>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#7DD3FC] bg-info-subtle px-2.5 py-0.5 text-xs font-medium text-info">
            <Icon name="info" size={12} />
            Advisory only
          </span>
          <Button size="sm" onClick={generate} disabled={busy === 'generate'}>
            <Icon name="sparkles" size={14} />
            {busy === 'generate' ? 'Generating…' : 'Generate suggestions'}
          </Button>
        </div>
        <p className="text-xs text-ink-2">Nothing changes until you approve. Approved rates apply to new bookings only, and every decision is written to the audit log.</p>
        <div className="overflow-x-auto rounded-lg border border-line">
          {!pricing.data ? (
            <Skeleton className="m-3 h-32" />
          ) : pricing.data.recommendations.filter((r) => r.status !== 'SUPERSEDED').length === 0 ? (
            <Empty title="No suggestions yet" body="Generate suggestions from the last 8 weeks of bookings." />
          ) : (
            <table className="stack w-full border-separate border-spacing-0 text-[13px]">
              <thead>
                <tr className="text-left text-[11px] font-semibold tracking-wide text-ink-2 uppercase">
                  <th scope="col" className="border-b border-line bg-subtle px-3 py-2.5" style={{ width: '27%' }}>Slot</th>
                  <th scope="col" className="border-b border-line bg-subtle px-3 py-2.5 text-right" style={{ width: '11%' }}>Current rate</th>
                  <th scope="col" className="border-b border-line bg-subtle px-3 py-2.5 text-right" style={{ width: '12%' }}>Suggested</th>
                  <th scope="col" className="border-b border-line bg-subtle px-3 py-2.5 text-right" style={{ width: '12%' }}>Expected lift</th>
                  <th scope="col" className="border-b border-line bg-subtle px-3 py-2.5" style={{ width: '13%' }}>Confidence</th>
                  <th scope="col" className="border-b border-line bg-subtle px-3 py-2.5 text-right" style={{ width: '25%' }}>Decision</th>
                </tr>
              </thead>
              <tbody>
                {pricing.data.recommendations.filter((r) => r.status !== 'SUPERSEDED').map((r) => (
                  <tr key={r.id}>
                    <td data-label="Slot" className="border-b border-line px-3 py-2.5">
                      <div className="font-semibold">
                        {DOW[r.dayOfWeek]} {r.window} · {r.courtName}
                      </div>
                      {r.status === 'PENDING' && <span className="mt-1 inline-flex items-center gap-1 rounded border border-dashed border-info bg-info-subtle px-1.5 py-0.5 text-[11px] font-semibold text-info">Draft · pending approval</span>}
                      <div className="text-xs text-ink-2" title={r.rationale}>
                        {r.utilizationPct}% full · {r.rationale.split('.')[0]}
                      </div>
                    </td>
                    <td data-label="Current rate" className="tnum border-b border-line px-3 py-2.5 text-right">{fmtMvr(r.currentRateMvr)}</td>
                    <td data-label="Suggested" className="tnum border-b border-line px-3 py-2.5 text-right font-semibold">
                      {fmtMvr(r.suggestedRateMvr)} <span className={r.suggestedRateMvr > r.currentRateMvr ? 'text-conflict-text' : 'text-info'}>{r.suggestedRateMvr > r.currentRateMvr ? '▲' : '▼'}</span>
                      <div className="text-[11px] font-medium text-ink-2">
                        {fmtMvr(r.currentRateMvr)} → {fmtMvr(r.suggestedRateMvr)} ({r.suggestedRateMvr >= r.currentRateMvr ? '+' : '−'}MVR {Math.abs(r.suggestedRateMvr - r.currentRateMvr)})
                      </div>
                    </td>
                    <td data-label="Expected lift" className="tnum border-b border-line px-3 py-2.5 text-right font-semibold text-primary">+{r.expectedLiftPct}%</td>
                    <td data-label="Confidence" className="border-b border-line px-3 py-2.5">
                      <span
                        className={`rounded px-2 py-0.5 text-xs font-medium ${r.confidence === 'HIGH' ? 'bg-primary-subtle text-primary' : r.confidence === 'MEDIUM' ? 'bg-hold-subtle text-hold-text' : 'bg-conflict-subtle text-conflict-text'}`}
                      >
                        {r.confidence[0] + r.confidence.slice(1).toLowerCase()}
                      </span>
                    </td>
                    <td data-label="Decision" className="border-b border-line px-3 py-2.5 text-right">
                      {r.status === 'PENDING' ? (
                        <span className="inline-flex gap-1.5">
                          <Button size="sm" disabled={busy === r.id} onClick={() => decide(r.id, 'dismiss')}>
                            Dismiss
                          </Button>
                          <Button size="sm" variant="primary" disabled={busy === r.id} onClick={() => decide(r.id, 'approve')}>
                            Approve
                          </Button>
                        </span>
                      ) : (
                        <StatusBadge status={r.status} />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Card>
        </div>
      )}
      {tab === 'catalog' && (
        <div role="tabpanel" id="panel-catalog" aria-labelledby="tab-catalog">
          <FacilitiesCourts />
        </div>
      )}
      {tab === 'checkin' && (
        <div role="tabpanel" id="panel-checkin" aria-labelledby="tab-checkin">
          <CheckinAudit />
        </div>
      )}
      <Modal open={!!cell} onClose={() => setCell(null)} label="Heat map drill-down" className="w-[min(440px,calc(100vw-24px))]">
        <div className="flex flex-col gap-3 p-5">
          {!cell ? (
            <Empty title="Pick a cell" body="Click any hour in the heat map." />
          ) : (
            <>
              <div className="flex items-start gap-2">
                <div className="flex-1">
                  <span className="text-[11px] font-semibold tracking-wide text-teal uppercase">Drill-down</span>
                  <h3 className="tnum text-base font-semibold">
                    {DOW[cell.dow]} · {String(cell.hour).padStart(2, '0')}:00–{String(cell.hour + 1).padStart(2, '0')}:00
                  </h3>
                </div>
                <span className="tnum text-2xl font-semibold text-teal">{grid?.map.get(`${cell.dow}:${cell.hour}`)?.utilizationPct ?? 0}%</span>
                <button onClick={() => setCell(null)} aria-label="Close drill-down" className="flex size-10 items-center justify-center rounded-md hover:bg-canvas">
                  <Icon name="x" size={14} />
                </button>
              </div>
              {!detail.data ? (
                <Skeleton className="h-40" />
              ) : (
                <>
                  <p className="tnum text-[13px] text-ink-2">
                    Waitlist requests in this hour: <strong className="text-ink">{detail.data.waitlistDemand}</strong>
                  </p>
                  <table className="tnum w-full text-[13px]">
                    <thead>
                      <tr className="text-left text-[11px] text-ink-2">
                        <th scope="col" className="py-1 font-medium">Court</th>
                        <th scope="col" className="py-1 text-right font-medium">Booked</th>
                        <th scope="col" className="py-1 text-right font-medium">Cancel</th>
                        <th scope="col" className="py-1 text-right font-medium">No-show</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.data.courts.map((c) => (
                        <tr key={c.courtId} className="border-t border-line">
                          <td className="py-1.5">{c.courtName}</td>
                          <td className="py-1.5 text-right font-medium">{c.utilizationPct}%</td>
                          <td className="py-1.5 text-right">{c.cancellationRatePct}%</td>
                          <td className={`py-1.5 text-right ${c.noShowRatePct > 8 ? 'font-semibold text-conflict-text' : ''}`}>{c.noShowRatePct}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="rounded-md bg-info-subtle p-2.5 text-xs text-info">
                    {(grid?.map.get(`${cell.dow}:${cell.hour}`)?.utilizationPct ?? 0) > 85
                      ? 'Demand exceeds capacity here. Check the Pricing suggestions tab.'
                      : (grid?.map.get(`${cell.dow}:${cell.hour}`)?.utilizationPct ?? 0) < 35
                        ? 'A quiet hour. An off-peak price could fill it.'
                        : 'Healthy demand. No action suggested.'}
                  </p>
                </>
              )}
            </>
          )}
        </div>
      </Modal>
    </div>
  );
}
