
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import useSWR from 'swr';
import { api } from '@/lib/api';
import { countdown, fmtDay, fmtTime } from '@/lib/format';
import type { Booking } from '@/lib/types';
import { Icon } from './icons';
import { useToast } from './providers';
import { downloadIcs } from '@/lib/download';
import { Button, Modal } from './ui';

interface QrToken {
  token: string;
  expiresAt: string;
  refreshAfterSeconds: number;
  checkInOpensAt: string;
  checkInClosesAt: string;
}

/** Fetches a short-lived signed token and re-fetches it before it expires. */
function PassBody({ booking, onClose, auto }: { booking: Booking; onClose: () => void; auto?: boolean }) {
  const { data, error } = useSWR<QrToken>(`/api/bookings/${booking.id}/qr${auto ? '?auto=1' : ''}`, { refreshInterval: (d) => (d ? d.refreshAfterSeconds * 1000 : 0) });
  const [img, setImg] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const [links, setLinks] = useState<{ google: string } | null>(null);
  const toast = useToast();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (data) void QRCode.toDataURL(data.token, { errorCorrectionLevel: 'M', margin: 1, width: 432, color: { dark: '#0F172A', light: '#FFFFFF' } }).then(setImg);
  }, [data]);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    api<{ google: string }>(`/api/bookings/${booking.id}/calendar-links`).then(setLinks).catch(() => undefined);
  }, [booking.id]);

  return (
    <div className="w-[400px] max-w-full overflow-hidden">
      <div className="flex items-center gap-2.5 bg-nav px-5 py-4 text-white">
        <div className="flex flex-1 flex-col">
          <span className="text-[11px] font-semibold tracking-wide text-accent uppercase">Check-in pass</span>
          <span className="text-base font-semibold">
            {booking.facilityName} · {booking.courtName}
          </span>
        </div>
        <button onClick={onClose} aria-label="Close pass" className="flex size-8 items-center justify-center rounded-md bg-nav-hover">
          <Icon name="x" size={16} />
        </button>
      </div>
      <div className="flex flex-col items-center gap-3.5 p-5">
        <div className="tnum flex gap-6 text-[13px]">
          <div className="flex flex-col items-center">
            <span className="text-xs text-ink-2">Date</span>
            <span className="font-semibold">{fmtDay(booking.start)}</span>
          </div>
          <div className="flex flex-col items-center">
            <span className="text-xs text-ink-2">Time</span>
            <span className="font-semibold">
              {fmtTime(booking.start)}–{fmtTime(booking.end)}
            </span>
          </div>
          <div className="flex flex-col items-center">
            <span className="text-xs text-ink-2">Ref</span>
            <span className="font-semibold">{booking.ref}</span>
          </div>
        </div>
        <div className="rounded-xl border border-line bg-white p-3">
          {img ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={img} width={216} height={216} alt={`QR code for booking ${booking.ref}`} data-qr-token={data?.token} />
          ) : (
            <div className="flex size-[216px] items-center justify-center text-sm text-ink-2">{error ? error.message : 'Generating…'}</div>
          )}
        </div>
        {data && (
          <p className="tnum text-xs text-ink-2">
            Code refreshes automatically · valid {countdown(new Date(data.expiresAt).getTime() - now)}
          </p>
        )}
        {data && (
          <p className="tnum flex w-full gap-2 rounded-lg bg-primary-subtle px-3 py-2.5 text-xs text-primary">
            <Icon name="clock" size={14} className="mt-px shrink-0" />
            <span>
              Scan at the front desk between <strong>{fmtTime(data.checkInOpensAt)}</strong> and <strong>{fmtTime(data.checkInClosesAt)}</strong>. Keep this pass open for a fresh code.
            </span>
          </p>
        )}
        <div className="grid w-full grid-cols-2 gap-2">
          <a
            href={`/api/bookings/${booking.id}/ics`}
            onClick={async (e) => {
              e.preventDefault();
              if (!(await downloadIcs(booking.id, booking.ref))) toast({ kind: 'info', title: 'Download blocked here', body: 'This viewer doesn’t allow downloads. Use Google Calendar instead.' });
            }}
            className="flex h-10 items-center justify-center gap-1.5 rounded-md border border-line-strong text-[13px] font-medium hover:bg-subtle">
            <Icon name="download" size={14} />
            Add .ics
          </a>
          <a
            href={links?.google ?? '#'} title="Opens Google Calendar in your browser (needs an internet connection)"
            target="_blank"
            rel="noopener noreferrer"
            aria-disabled={!links}
            className="flex h-10 items-center justify-center gap-1.5 rounded-md border border-line-strong text-[13px] font-medium hover:bg-subtle"
          >
            <Icon name="external" size={14} />
            Google Calendar
          </a>
        </div>
        {data && (
          <Button
            className="w-full"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(data.token);
                setCopied(true);
              } catch {
                toast({ kind: 'error', title: 'Copy was blocked', body: data.token });
              }
            }}
          >
            {copied ? 'Pass code copied — paste it on Check-in & audit' : 'Copy pass code'}
          </Button>
        )}
        <Button variant="primary" size="lg" className="w-full" onClick={onClose}>
          Done
        </Button>
      </div>
    </div>
  );
}

export function QrPassModal({ booking, onClose, auto }: { booking: Booking | null; onClose: () => void; auto?: boolean }) {
  return (
    <Modal open={!!booking} onClose={onClose} label="QR check-in pass">
      {booking && <PassBody booking={booking} onClose={onClose} auto={auto} />}
    </Modal>
  );
}
