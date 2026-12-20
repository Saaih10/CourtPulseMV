// Small dependency-free SVG line chart: lines, an optional interval band, a "today" marker,
// hover and keyboard (←/→) inspection. Replaces a charting library to keep the demo light.
import { useEffect, useId, useRef, useState } from 'react';

export interface ChartSeries {
  name: string;
  color: string;
  values: (number | null)[];
  dash?: string;
  width?: number;
}
export interface ChartBand {
  name: string;
  color: string;
  lo: (number | null)[];
  hi: (number | null)[];
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(640);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(Math.max(280, Math.round(el.getBoundingClientRect().width)));
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => e && setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

const M = { top: 10, right: 12, bottom: 24, left: 38 };

export function TimeChart({
  labels,
  series,
  band,
  markIndex,
  markLabel = 'Today',
  dividers = [],
  height = 260,
  yMax = 100,
  unit = '%',
  ariaLabel,
}: {
  labels: string[];
  series: ChartSeries[];
  band?: ChartBand;
  markIndex?: number;
  markLabel?: string;
  /** Indices where a faint vertical rule is drawn (for example backtest fold boundaries). */
  dividers?: number[];
  height?: number;
  yMax?: number;
  unit?: string;
  ariaLabel: string;
}) {
  const [box, w] = useWidth<HTMLDivElement>();
  const id = useId();
  const [active, setActive] = useState<number | null>(null);
  const n = labels.length;
  const iw = w - M.left - M.right;
  const ih = height - M.top - M.bottom;
  const x = (i: number) => M.left + (n <= 1 ? 0 : (i / (n - 1)) * iw);
  const y = (v: number) => M.top + ih - (Math.max(0, Math.min(yMax, v)) / yMax) * ih;
  const path = (vals: (number | null)[]) => {
    let d = '';
    let pen = false;
    vals.forEach((v, i) => {
      if (v == null) {
        pen = false;
        return;
      }
      d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  const bandPath = () => {
    if (!band) return '';
    const idx = band.lo.map((_, i) => i).filter((i) => band.lo[i] != null && band.hi[i] != null);
    if (!idx.length) return '';
    return `${idx.map((i, k) => `${k ? 'L' : 'M'}${x(i).toFixed(1)} ${y(band.hi[i]!).toFixed(1)}`).join('')}${[...idx].reverse().map((i) => `L${x(i).toFixed(1)} ${y(band.lo[i]!).toFixed(1)}`).join('')}Z`;
  };
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(iw / 62))));
  const ticks = [0, yMax / 4, yMax / 2, (yMax * 3) / 4, yMax];
  const at = (clientX: number) => {
    const r = box.current?.getBoundingClientRect();
    if (!r || n < 1) return;
    setActive(Math.max(0, Math.min(n - 1, Math.round(((clientX - r.left - M.left) / iw) * (n - 1)))));
  };
  const fmt = (v: number | null | undefined) => (v == null ? '–' : `${Math.round(v * 10) / 10}${unit}`);
  const tipLeft = active == null ? 0 : Math.min(Math.max(x(active) - 80, 0), w - 168);

  return (
    <div ref={box} className="relative w-full">
      <svg
        width={w}
        height={height}
        role="img"
        aria-label={ariaLabel}
        aria-describedby={`${id}-live`}
        tabIndex={0}
        className="block rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        onPointerMove={(e) => at(e.clientX)}
        onPointerLeave={() => setActive(null)}
        onBlur={() => setActive(null)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') setActive((a) => Math.min(n - 1, (a ?? -1) + 1));
          else if (e.key === 'ArrowLeft') setActive((a) => Math.max(0, (a ?? n) - 1));
          else if (e.key === 'Home') setActive(0);
          else if (e.key === 'End') setActive(n - 1);
          else if (e.key === 'Escape') setActive(null);
          else return;
          e.preventDefault();
        }}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={M.left} x2={w - M.right} y1={y(t)} y2={y(t)} stroke="#E2E8F0" strokeWidth={1} />
            <text x={M.left - 6} y={y(t) + 4} textAnchor="end" fontSize={11} fill="#475569">
              {Math.round(t)}
              {unit}
            </text>
          </g>
        ))}
        {labels.map((l, i) =>
          (i % every === 0 && (n - 1 - i >= every * 0.6 || i === n - 1)) || i === n - 1 ? (
            <text key={l + i} x={x(i)} y={height - 6} textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'} fontSize={11} fill="#475569">
              {l.slice(5)}
            </text>
          ) : null,
        )}
        {dividers.map((d) => (
          <line key={d} x1={x(d - 0.5)} x2={x(d - 0.5)} y1={M.top} y2={M.top + ih} stroke="#CBD5E1" strokeDasharray="2 3" />
        ))}
        {band && <path d={bandPath()} fill={band.color} fillOpacity={0.18} />}
        {markIndex != null && markIndex >= 0 && (
          <g>
            <line x1={x(markIndex)} x2={x(markIndex)} y1={M.top} y2={M.top + ih} stroke="#94A3B8" strokeDasharray="3 3" />
            <text x={x(markIndex) + 4} y={M.top + 11} fontSize={11} fill="#0F172A">
              {markLabel}
            </text>
          </g>
        )}
        {series.map((s) => (
          <path key={s.name} d={path(s.values)} fill="none" stroke={s.color} strokeWidth={s.width ?? 2} strokeDasharray={s.dash} strokeLinejoin="round" strokeLinecap="round" />
        ))}
        {active != null && (
          <g pointerEvents="none">
            <line x1={x(active)} x2={x(active)} y1={M.top} y2={M.top + ih} stroke="#0F172A" strokeOpacity={0.35} />
            {series.map((s) => (s.values[active] != null ? <circle key={s.name} cx={x(active)} cy={y(s.values[active]!)} r={4} fill="#fff" stroke={s.color} strokeWidth={2} /> : null))}
          </g>
        )}
      </svg>
      <div id={`${id}-live`} className="sr-only" aria-live="polite">
        {active != null && `${labels[active]}: ${series.map((s) => `${s.name} ${fmt(s.values[active])}`).join(', ')}`}
      </div>
      {active != null && (
        <div role="tooltip" className="tnum pointer-events-none absolute top-1 z-10 w-[168px] rounded-md bg-ink px-2.5 py-2 text-xs text-white shadow-lg" style={{ left: tipLeft }}>
          <strong className="font-semibold">{labels[active]}</strong>
          {series.map((s) =>
            s.values[active] != null ? (
              <div key={s.name} className="flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-3" style={{ background: s.color }} />
                <span className="flex-1">{s.name}</span>
                {fmt(s.values[active])}
              </div>
            ) : null,
          )}
          {band && band.lo[active] != null && band.hi[active] != null && (
            <div className="text-line-strong">
              {band.name} {fmt(band.lo[active])}–{fmt(band.hi[active])}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function ChartLegend({ items }: { items: { name: string; color: string; dash?: boolean; band?: boolean }[] }) {
  return (
    <div className="flex flex-wrap gap-x-3.5 gap-y-1 text-[11px] text-ink-2">
      {items.map((i) => (
        <span key={i.name} className="flex items-center gap-1.5">
          {i.band ? (
            <span className="inline-block h-2.5 w-4 rounded-sm" style={{ background: i.color, opacity: 0.3 }} />
          ) : (
            <svg width="18" height="6" aria-hidden="true">
              <line x1="0" x2="18" y1="3" y2="3" stroke={i.color} strokeWidth="2" strokeDasharray={i.dash ? '4 3' : undefined} />
            </svg>
          )}
          {i.name}
        </span>
      ))}
    </div>
  );
}
