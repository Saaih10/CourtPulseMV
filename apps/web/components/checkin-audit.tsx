
import { useEffect, useRef, useState } from 'react';
import useSWR from 'swr';
import { Icon, type IconName } from '@/components/icons';
import { Button, Card, Empty, Skeleton } from '@/components/ui';
import { WalkInCard } from '@/components/walk-in';
import { api, ApiError } from '@/lib/api';
import { fmtTime } from '@/lib/format';
import type { Booking } from '@/lib/types';
import { T } from '@/lib/i18n';


interface AuditEntry {
  id: number;
  at: string;
  event: string;
  actorType: string;
  actorName: string | null;
  bookingRef: string | null;
  courtName: string | null;
  payload: Record<string, unknown>;
  hash: string;
}
interface ScanResult {
  ok: boolean;
  code?: string;
  title: string;
  body: string;
  at: number;
}

const EVENT_COLOR: Record<string, string> = {
  STATUS_CHECKED_IN: 'text-info',
  CHECKIN_REJECTED: 'text-conflict-text',
  CONFLICT_BLOCKED: 'text-conflict-text',
  BOOKING_CONFIRMED: 'text-primary',
  BOOKING_WALK_IN: 'text-primary',
  BOOKING_PHONE: 'text-primary',
  FACILITY_CREATED: 'text-teal',
  FACILITY_UPDATED: 'text-teal',
  COURT_CREATED: 'text-teal',
  COURT_UPDATED: 'text-teal',
  WAITLIST_OFFERED: 'text-hold-text',
  BOOKING_HELD: 'text-hold-text',
  PRICE_APPROVED: 'text-teal',
  STATUS_CANCELLED: 'text-ink-2',
  STATUS_EXPIRED: 'text-ink-2',
};

function describe(e: AuditEntry): string {
  const p = e.payload as Record<string, string | number>;
  if (e.event === 'CHECKIN_REJECTED') return String(p.reason ?? '').replaceAll('_', ' ').toLowerCase();
  if (e.event === 'CONFLICT_BLOCKED') return `slot ${p.slot_start ? fmtTime(String(p.slot_start)) : ''}`;
  if (e.event.startsWith('STATUS_')) return `${String(p.from ?? '').toLowerCase()} → ${String(p.to ?? '').toLowerCase()}`;
  if (e.event === 'PRICE_APPROVED' || e.event === 'PRICE_DISMISSED') return `MVR ${p.from} → ${p.to}`;
  if (e.event === 'BOOKING_WALK_IN') return `${p.guest ?? 'guest'} · MVR ${p.price_mvr}`;
  if (e.event === 'BOOKING_PHONE') return `${p.guest ?? 'caller'} ${p.guest_phone ?? ''} · MVR ${p.price_mvr}`;
  if (e.event === 'FACILITY_CREATED') return `${p.name} · ${String(p.island ?? '').replaceAll('_', ' ').toLowerCase()}`;
  if (e.event === 'COURT_CREATED') return `${p.name} · MVR ${p.base_rate_mvr}/hr · ${p.hours}`;
  if (e.event === 'FACILITY_UPDATED' || e.event === 'COURT_UPDATED') {
    const ch = (p.changes ?? {}) as unknown as Record<string, [unknown, unknown]>;
    return Object.entries(ch).map(([k, [a, b]]) => `${k.replaceAll('_', ' ')} ${a} → ${b}`).join(' · ');
  }
  if (e.event === 'WAITLIST_OFFERED') return `${p.candidates} candidates · hold ${p.hold_minutes} min`;
  return '';
}

/** Each rejection has its own icon, border style and text label, so none relies on colour alone. */
const REJECT: Record<string, { icon: IconName; label: string; border: string; text: string }> = {
  EXPIRED: { icon: 'clock', label: 'EXPIRED', border: 'border-2 border-dashed border-hold', text: 'text-hold-text' },
  REPLAYED: { icon: 'refresh', label: 'REPLAYED', border: 'border-2 border-solid border-conflict-text', text: 'text-conflict-text' },
  WRONG_FACILITY: { icon: 'pin', label: 'WRONG FACILITY', border: 'border-2 border-double border-info', text: 'text-info' },
  OUTSIDE_WINDOW: { icon: 'calendar', label: 'OUTSIDE WINDOW', border: 'border-2 border-dotted border-hold', text: 'text-hold-text' },
  MALFORMED: { icon: 'qr', label: 'MALFORMED', border: 'border-2 border-dotted border-conflict-text', text: 'text-conflict-text' },
  BAD_SIGNATURE: { icon: 'shield', label: 'BAD SIGNATURE', border: 'border-2 border-dashed border-conflict-text', text: 'text-conflict-text' },
  ALREADY_CHECKED_IN: { icon: 'check', label: 'ALREADY CHECKED IN', border: 'border-2 border-solid border-info', text: 'text-info' },
  NOT_CONFIRMED: { icon: 'userX', label: 'NOT CONFIRMED', border: 'border-2 border-solid border-hold', text: 'text-hold-text' },
  NOT_FOUND: { icon: 'search', label: 'NOT FOUND', border: 'border-2 border-dotted border-info', text: 'text-info' },
};

type CamState = 'off' | 'starting' | 'on' | 'denied' | 'unsupported';

function useCamera(onCode: (code: string) => void) {
  const [state, setState] = useState<CamState>('off');
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const stop = () => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    setState('off');
  };
  useEffect(() => () => stream.current?.getTracks().forEach((t) => t.stop()), []);
  const start = async () => {
    if (!navigator.mediaDevices?.getUserMedia) return setState('unsupported');
    setState('starting');
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      stream.current = s;
      setState('on');
      requestAnimationFrame(() => {
        if (video.current) {
          video.current.srcObject = s;
          void video.current.play().catch(() => undefined);
        }
      });
      const Detector = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => { detect: (v: HTMLVideoElement) => Promise<{ rawValue: string }[]> } }).BarcodeDetector;
      // Chrome and Android have a built-in QR detector. Safari (iPhone) and Firefox do not, so there the
      // html5-qrcode decoder reads still frames from the same camera stream.
      const det = Detector ? new Detector({ formats: ['qr_code'] }) : null;
      let fallback: { scanFile: (f: File, show: boolean) => Promise<string> } | null = null;
      if (!det) {
        // html5-qrcode wants a host element; it is only used to decode stills, so keep it out of sight.
        if (!document.getElementById('qr-decode-host')) {
          const host = document.createElement('div');
          host.id = 'qr-decode-host';
          host.hidden = true;
          document.body.appendChild(host);
        }
        const m = await import('html5-qrcode');
        fallback = new m.Html5Qrcode('qr-decode-host', { verbose: false, formatsToSupport: [m.Html5QrcodeSupportedFormats.QR_CODE] });
      }
      const canvas = document.createElement('canvas');
      const tick = async () => {
        if (!stream.current) return;
        try {
          const v = video.current;
          if (det && v) {
            const r = await det.detect(v);
            if (r[0]?.rawValue) onCode(r[0].rawValue);
          } else if (fallback && v && v.videoWidth) {
            canvas.width = v.videoWidth;
            canvas.height = v.videoHeight;
            canvas.getContext('2d')?.drawImage(v, 0, 0);
            const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', 0.8));
            if (blob) onCode(await fallback.scanFile(new File([blob], 'frame.jpg', { type: 'image/jpeg' }), false));
          }
        } catch {
          /* no code in this frame yet */
        }
        setTimeout(() => void tick(), det ? 600 : 800);
      };
      void tick();
    } catch {
      setState('denied');
    }
  };
  return { state, video, start, stop };
}

export function CheckinAudit() {
  const [results, setResults] = useState<ScanResult[]>([]);
  const [manual, setManual] = useState('');
  const [bookingRef, setBookingRef] = useState('');
  const lastCode = useRef('');
  const audit = useSWR<{ entries: AuditEntry[] }>('/api/admin/audit?limit=40', { refreshInterval: 5000 });
  const verify = useSWR<{ intact: boolean; chains: number; entries: number }>('/api/admin/audit/verify', { refreshInterval: 60000 });

  const submit = async (token: string, ref?: string) => {
    try {
      const r = await api<{ booking: Booking }>('/api/admin/checkin/scan', { method: 'POST', json: ref ? { ref } : { token } });
      setResults((x) => [{ ok: true, title: `${r.booking.ref} · Checked in`, body: `${r.booking.courtName} · ${fmtTime(r.booking.start)}–${fmtTime(r.booking.end)}`, at: Date.now() }, ...x].slice(0, 6));
    } catch (err) {
      const e = err as ApiError;
      setResults((x) => [{ ok: false, code: e.code, title: REJECT[e.code]?.label ?? e.code.replaceAll('_', ' '), body: e.message, at: Date.now() }, ...x].slice(0, 6));
    }
    void audit.mutate();
  };
  const cam = useCamera((code) => {
    if (code === lastCode.current) return;
    lastCode.current = code;
    void submit(code);
  });

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h2 className="text-[18px] leading-7 font-semibold tracking-tight"><T>Front desk: check-in, walk-ins and audit log</T></h2>
        <p className="mt-0.5 text-[13px] text-ink-2">Scan player passes at the front desk. Every scan, booking change and pricing decision is recorded in an append-only, hash-chained log.</p>
      </div>
      <div className="flex flex-wrap items-start gap-4">
        <div className="flex w-full max-w-[400px] flex-[1_1_320px] flex-col gap-4">
        <Card className="flex flex-col gap-3 p-4">
          <h2 className="text-base font-semibold"><T>Scanner</T></h2>
          <div className="relative flex h-[180px] flex-col items-center justify-center gap-2 overflow-hidden rounded-lg border border-dashed border-line-strong bg-subtle text-ink-3">
            {cam.state === 'on' ? (
              <>
                <video ref={cam.video} muted playsInline className="absolute inset-0 size-full object-cover" aria-label="Camera preview" />
                <button onClick={cam.stop} className="absolute right-2 bottom-2 h-10 rounded-md bg-ink/80 px-3 text-xs font-semibold text-white">Stop camera</button>
              </>
            ) : (
              <>
                <Icon name="qr" size={36} />
                {cam.state === 'denied' ? (
                  <span role="status" className="max-w-[260px] px-3 text-center text-xs text-hold-text">
                    <strong>Camera blocked or unavailable.</strong> No problem: paste the pass code or type the booking reference below.
                  </span>
                ) : cam.state === 'unsupported' ? (
                  <span role="status" className="max-w-[260px] px-3 text-center text-xs text-hold-text">This browser has no camera access. Paste the pass code or type the booking reference.</span>
                ) : (
                  <Button size="sm" onClick={() => void cam.start()} disabled={cam.state === 'starting'}>
                    <Icon name="scan" size={14} />
                    {cam.state === 'starting' ? 'Asking for the camera…' : 'Start camera'}
                  </Button>
                )}
              </>
            )}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (manual.trim()) void submit(manual.trim());
              setManual('');
            }}
            className="flex gap-2"
          >
            <label className="sr-only" htmlFor="manual-token">
              Pass code
            </label>
            <input id="manual-token" value={manual} onChange={(e) => setManual(e.target.value)} placeholder="Or paste a pass code" className="h-10 min-w-0 flex-1 rounded-md border border-line-strong px-2.5 text-[13px]" />
            <Button type="submit" className="h-10">Check in</Button>
          </form>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (bookingRef.trim()) void submit('', bookingRef.trim());
              setBookingRef('');
            }}
            className="flex gap-2"
          >
            <label className="sr-only" htmlFor="booking-ref">
              Booking reference
            </label>
            <input id="booking-ref" value={bookingRef} onChange={(e) => setBookingRef(e.target.value)} placeholder="Or a booking reference, e.g. CP-9UB-2UBM" className="h-10 min-w-0 flex-1 rounded-md border border-line-strong px-2.5 text-[13px]" />
            <Button type="submit" className="h-10">Find</Button>
          </form>
          <Button
              variant="primary"
              onClick={async () => {
                try {
                  const r = await api<{ token: string }>('/api/admin/demo/sample-pass', { method: 'POST', json: {} });
                  await submit(r.token);
                } catch (err) {
                  setResults((x) => [{ at: Date.now(), ok: false, title: 'No sample pass available', body: err instanceof Error ? err.message : '' }, ...x]);
                }
              }}
            >
              <Icon name="scan" size={16} />
              Use a sample pass
            </Button>
          <p className="-mt-1 text-xs text-ink-3">The camera is optional. A sample pass is a fresh code for a player arriving now; pasting a code that was already used shows the replay rejection.</p>
          <div className="flex flex-col gap-2" aria-live="polite">
            {results.length === 0 && <p className="text-xs text-ink-2">Results appear here. Expired, replayed and out-of-window codes are rejected.</p>}
            {results.map((r) => (
              <div key={r.at} className={`flex gap-2.5 rounded-lg px-3 py-2.5 ${r.ok ? 'border border-primary-border bg-primary-subtle' : `${REJECT[r.code ?? '']?.border ?? 'border-2 border-solid border-conflict-text'} bg-conflict-subtle`}`}>
                <Icon name={r.ok ? 'check' : REJECT[r.code ?? '']?.icon ?? 'alert'} size={18} className={r.ok ? 'text-primary' : REJECT[r.code ?? '']?.text ?? 'text-conflict-text'} />
                <div className="flex flex-col text-xs">
                  <strong className={`text-[13px] ${r.ok ? 'text-primary' : REJECT[r.code ?? '']?.text ?? 'text-conflict-text'}`}>{r.ok ? r.title : `Rejected: ${r.title}`}</strong>
                  <span className="text-ink-2">{r.body}</span>
                </div>
              </div>
            ))}
          </div>
        </Card>
        <WalkInCard onBooked={() => void audit.mutate()} />
        </div>
        <Card className="flex min-w-0 flex-[999_1_560px] flex-col gap-3 p-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="flex-1 text-base font-semibold"><T>Booking audit log</T></h2>
            {verify.data && (
              <span className={`tnum inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${verify.data.intact ? 'bg-canvas text-ink' : 'bg-conflict-subtle text-conflict-text'}`}>
                <Icon name="lock" size={12} />
                Append-only · {verify.data.intact ? `${verify.data.entries.toLocaleString()} entries verified` : 'CHAIN BROKEN'}
              </span>
            )}
            <Button
              size="sm"
              onClick={async () => {
                const r = await api<{ intact: boolean; chains: number; entries: number }>('/api/admin/audit/verify?manual=1');
                await verify.mutate(r, { revalidate: false });
                setResults((x) => [{ at: Date.now(), ok: r.intact, title: r.intact ? 'Audit chain intact' : 'Audit chain broken', body: `${r.entries.toLocaleString()} entries across ${r.chains} chains re-hashed and checked.` }, ...x]);
              }}
            >
              <Icon name="shield" size={14} />
              Verify now
            </Button>
          </div>
          <div className="overflow-x-auto rounded-lg border border-line">
            {!audit.data ? (
              <Skeleton className="m-3 h-40" />
            ) : audit.data.entries.length === 0 ? (
              <Empty title="No events yet" />
            ) : (
              <table className="stack w-full border-separate border-spacing-0 text-[13px]">
                <thead>
                  <tr className="text-left text-[11px] font-semibold tracking-wide text-ink-2 uppercase">
                    <th scope="col" className="border-b border-line bg-subtle px-3 py-2.5" style={{ width: '12%' }}>Time</th>
                    <th scope="col" className="border-b border-line bg-subtle px-3 py-2.5" style={{ width: '22%' }}>Event</th>
                    <th scope="col" className="border-b border-line bg-subtle px-3 py-2.5" style={{ width: '28%' }}>Target</th>
                    <th scope="col" className="border-b border-line bg-subtle px-3 py-2.5" style={{ width: '20%' }}>Actor</th>
                    <th scope="col" className="border-b border-line bg-subtle px-3 py-2.5" style={{ width: '18%' }}>Hash</th>
                  </tr>
                </thead>
                <tbody>
                  {audit.data.entries.map((e) => (
                    <tr key={e.id}>
                      <td data-label="Time" className="tnum border-b border-line px-3 py-2">{new Date(e.at).toLocaleTimeString('en-GB', { timeZone: 'Indian/Maldives' })}</td>
                      <td data-label="Event" className="border-b border-line px-3 py-2">
                        <span className={`text-xs font-semibold ${EVENT_COLOR[e.event] ?? 'text-ink-2'}`}>{e.event}</span>
                        <div className="text-[11px] text-ink-2">{describe(e)}</div>
                      </td>
                      <td data-label="Target" className="tnum border-b border-line px-3 py-2">{[e.bookingRef, e.courtName].filter(Boolean).join(' · ') || '—'}</td>
                      <td data-label="Actor" className="border-b border-line px-3 py-2">
                        {e.actorType}
                        {e.actorName ? ` · ${e.actorName}` : ''}
                      </td>
                      <td data-label="Hash" className="tnum border-b border-line px-3 py-2 font-mono text-xs text-ink-2" title={e.hash}>
                        {e.hash.slice(0, 4)}…{e.hash.slice(-4)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
