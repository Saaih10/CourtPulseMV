import { useEffect, useMemo, useRef, useState } from 'react';
import type { Court, Recommendation } from '@/lib/types';

// Simplified island outlines drawn as plain SVG, so the map needs no tiles, network or map library
// and works offline and inside sandboxed frames.
const ISLANDS: { name: string; at: [number, number]; ring: [number, number][] }[] = [
  { name: 'Malé', at: [4.1735, 73.5095], ring: [[4.1702, 73.4995], [4.1722, 73.5205], [4.1768, 73.5228], [4.1795, 73.5155], [4.1790, 73.5035], [4.1748, 73.4985]] },
  { name: 'Hulhulé (airport)', at: [4.1955, 73.5275], ring: [[4.1830, 73.5250], [4.2040, 73.5335], [4.2062, 73.5292], [4.1852, 73.5205]] },
  { name: 'Hulhumalé Phase 1', at: [4.2105, 73.5372], ring: [[4.2005, 73.5335], [4.2172, 73.5432], [4.2198, 73.5378], [4.2030, 73.5288]] },
  { name: 'Hulhumalé Phase 2', at: [4.2325, 73.5410], ring: [[4.2180, 73.5392], [4.2425, 73.5492], [4.2452, 73.5420], [4.2205, 73.5338]] },
];

const PAD = 56;
const MIN_SPAN = 0.012; // degrees: never zoom closer than a few hundred metres

function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [s, setS] = useState({ w: 640, h: 440 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      const r = el.getBoundingClientRect();
      setS({ w: Math.max(260, Math.round(r.width)), h: Math.max(320, Math.round(r.height)) });
    };
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, s] as const;
}

export default function CourtMap({
  courts,
  selectedId,
  onSelect,
  coords,
  recs,
  time,
}: {
  courts: Court[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  coords: { lat: number; lng: number } | null;
  /** Per-court availability at the chosen time, used for the pin states. */
  recs?: Map<string, Recommendation>;
  time?: string;
}) {
  const [box, { w, h }] = useSize<HTMLDivElement>();
  const [zoom, setZoom] = useState(1);
  useEffect(() => setZoom(1), [courts.length, coords]);

  // One pin per facility, labelled with its lowest rate; selecting picks that facility's first court.
  const groups = useMemo(() => {
    const byFacility = new Map<string, Court[]>();
    for (const c of courts) byFacility.set(c.facilityId, [...(byFacility.get(c.facilityId) ?? []), c]);
    return [...byFacility.values()];
  }, [courts]);

  const proj = useMemo(() => {
    const pts: [number, number][] = courts.map((c) => [c.lat, c.lng]);
    if (coords) pts.push([coords.lat, coords.lng]);
    if (!pts.length) for (const i of ISLANDS) pts.push(...i.ring);
    const lats = pts.map((p) => p[0]);
    const lngs = pts.map((p) => p[1]);
    const lat0 = (Math.min(...lats) + Math.max(...lats)) / 2;
    const lng0 = (Math.min(...lngs) + Math.max(...lngs)) / 2;
    const k = Math.cos((lat0 * Math.PI) / 180); // longitude shrinks with latitude
    const spanX = Math.max(MIN_SPAN, (Math.max(...lngs) - Math.min(...lngs)) * k);
    const spanY = Math.max(MIN_SPAN, Math.max(...lats) - Math.min(...lats));
    const scale = (Math.min((w - PAD * 2) / spanX, (h - PAD * 2) / spanY) * zoom);
    return ([lat, lng]: [number, number]) => [w / 2 + (lng - lng0) * k * scale, h / 2 - (lat - lat0) * scale] as [number, number];
  }, [courts, coords, w, h, zoom]);

  const ring = (pts: [number, number][]) => pts.map((p) => proj(p).map((n) => n.toFixed(1)).join(',')).join(' ');
  const me = coords ? proj([coords.lat, coords.lng]) : null;

  return (
    <div ref={box} className="relative h-full min-h-[420px] w-full overflow-hidden rounded-[10px] bg-[#E0F2FE]">
      <svg width={w} height={h} role="group" aria-label="Map of facilities in Malé and Hulhumalé" className="block">
        {ISLANDS.map((i) => {
          const [tx, ty] = proj(i.at);
          return (
            <g key={i.name}>
              <polygon points={ring(i.ring)} fill="#F8FAFC" stroke="#CBD5E1" strokeWidth={1} strokeLinejoin="round" />
              {tx > 0 && tx < w && ty > 0 && ty < h && (
                <text x={tx} y={ty} textAnchor="middle" fontSize={11} fontWeight={600} fill="#475569" pointerEvents="none">
                  {i.name}
                </text>
              )}
            </g>
          );
        })}
        {me && (
          <g aria-label="Your location">
            <circle cx={me[0]} cy={me[1]} r={14} fill="#0369A1" opacity={0.15} />
            <circle cx={me[0]} cy={me[1]} r={7} fill="#0369A1" stroke="#fff" strokeWidth={2} />
          </g>
        )}
        {groups.map((group) => {
          const first = group[0]!;
          const selected = group.some((c) => c.id === selectedId);
          const open = group.reduce((n, c) => n + c.openSlots, 0);
          const price = Math.min(...group.map((c) => c.baseRateMvr));
          const [px, py] = proj([first.lat, first.lng]);
          // Pin state at the chosen time: free now, full with a nearer free time, or full all day.
          const rs = group.map((c) => recs?.get(c.id)).filter(Boolean) as Recommendation[];
          const freeNow = rs.length ? rs.some((r) => r.available) : open > 0;
          const alts = rs.map((r) => r.alternativeStart).filter(Boolean).sort() as string[];
          const state: 'free' | 'alt' | 'full' = freeNow ? 'free' : alts.length ? 'alt' : 'full';
          const sub = state === 'free' ? `${open} open` : state === 'alt' ? `Free ${alts[0]}` : 'Full';
          const label = `MVR ${price}`;
          const bw = Math.max(label.length, sub.length) * 7.4 + 22;
          const look = selected
            ? { fill: '#047857', stroke: '#064E3B', ink: '#FFFFFF', sub: '#D1FAE5', dash: undefined }
            : state === 'free'
              ? { fill: '#FFFFFF', stroke: '#047857', ink: '#0F172A', sub: '#047857', dash: undefined }
              : state === 'alt'
                ? { fill: '#F0FDFA', stroke: '#0F766E', ink: '#0F172A', sub: '#0F766E', dash: '2 3' }
                : { fill: '#FFFBEB', stroke: '#B45309', ink: '#92400E', sub: '#92400E', dash: '5 3' };
          const icon = state === 'free' ? '●' : state === 'alt' ? '↻' : '✕';
          const name = `${first.facilityName}: from MVR ${price}. ${state === 'free' ? `${open} open slots` : state === 'alt' ? `Full at ${time ?? 'that time'}, nearest free time ${alts[0]}` : 'Full'}`;
          return (
            <g
              key={first.facilityId}
              role="button"
              tabIndex={0}
              aria-label={name}
              aria-pressed={selected}
              onClick={() => onSelect(first.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelect(first.id);
                }
              }}
              className="cursor-pointer outline-none [&:focus-visible>rect]:stroke-[#0F172A] [&:focus-visible>rect]:stroke-[3]"
              transform={`translate(${px.toFixed(1)} ${py.toFixed(1)})`}
            >
              <title>{`${name}. ${group.length} ${group.length > 1 ? 'courts' : 'court'}.`}</title>
              <path d="M-6 -10 L0 -2 L6 -10 Z" fill={look.fill} stroke={look.stroke} strokeWidth={1.5} />
              <rect x={-bw / 2} y={-46} width={bw} height={38} rx={8} fill={look.fill} stroke={look.stroke} strokeWidth={2} strokeDasharray={look.dash} />
              <text x={0} y={-30} textAnchor="middle" fontSize={12.5} fontWeight={700} fill={look.ink} style={{ fontVariantNumeric: 'tabular-nums' }}>
                {label}
              </text>
              <text x={0} y={-15} textAnchor="middle" fontSize={11} fontWeight={600} fill={look.sub} style={{ fontVariantNumeric: 'tabular-nums' }}>
                <tspan aria-hidden="true">{icon} </tspan>
                {sub}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="absolute bottom-2 left-2 flex max-w-[calc(100%-1rem)] flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-line-strong bg-card/95 px-2.5 py-1.5 text-[11px] text-ink-2 shadow-sm">
        <span className="font-semibold text-ink">Pins at {time ?? 'the chosen time'}</span>
        <span><span aria-hidden="true" className="text-primary">●</span> Open: solid green</span>
        <span><span aria-hidden="true" className="text-teal">↻</span> Full, nearest free time: dotted teal</span>
        <span><span aria-hidden="true" className="text-hold-text">✕</span> Full: dashed amber</span>
        <span>Price is the lowest MVR/hour. Pay at the desk.</span>
      </div>
      <div className="absolute top-2 right-2 flex flex-col overflow-hidden rounded-md border border-line-strong bg-card shadow-sm">
        <button type="button" onClick={() => setZoom((z) => Math.min(4, z * 1.4))} aria-label="Zoom in" className="flex size-9 items-center justify-center text-lg leading-none hover:bg-subtle focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary">
          +
        </button>
        <button type="button" onClick={() => setZoom((z) => Math.max(0.6, z / 1.4))} aria-label="Zoom out" className="flex size-9 items-center justify-center border-t border-line text-lg leading-none hover:bg-subtle focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary">
          −
        </button>
      </div>
    </div>
  );
}
