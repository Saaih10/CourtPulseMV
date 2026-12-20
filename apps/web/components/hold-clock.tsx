import { mmss, secondsLeft, untilClock, useClock } from '@/lib/clock';

/** Remaining time and the "until" clock time for one hold, both computed from the same expiry timestamp. */
export function HoldClock({ expiresAt, variant }: { expiresAt: string; variant: 'big' | 'badge' }) {
  const now = useClock();
  const s = secondsLeft(expiresAt, now);
  const until = untilClock(expiresAt);
  if (variant === 'big') {
    return (
      <>
        <div className="flex items-baseline gap-2">
          <span role="timer" aria-label={s === 0 ? 'Hold expired' : `${Math.floor(s / 60)} minutes ${s % 60} seconds left to claim`} className="tnum text-4xl leading-10 font-semibold tracking-tight text-hold-text">
            {mmss(s)}
          </span>
          <span className="text-xs text-hold-text">{s === 0 ? 'expired' : 'left to claim'}</span>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-[#FDE68A]" aria-hidden="true">
          <div className="h-full rounded-full bg-hold transition-[width]" style={{ width: `${Math.min(100, (s / (15 * 60)) * 100)}%` }} />
        </div>
        <span className="tnum text-xs text-hold-text">Hold ends {until} · then it goes to the next player</span>
      </>
    );
  }
  return <span className="tnum">{s === 0 ? 'Offer expired' : `Offer · ${mmss(s)} left · until ${until}`}</span>;
}
