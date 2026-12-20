
import { useRef, useState } from 'react';
import { fmtMvr } from '@/lib/format';
import { useT } from '@/lib/i18n';
import type { Slot } from '@/lib/types';
import { Icon } from './icons';

const STYLE: Record<Slot['state'] | 'SELECTED' | 'WAITLIST', string> = {
  AVAILABLE: 'border-line-strong bg-card text-ink hover:border-primary hover:bg-primary-subtle hover:text-primary',
  SELECTED: 'border-primary bg-primary text-white ring-1 ring-primary',
  WAITLIST: 'border-dashed border-teal-accent bg-card text-teal hover:bg-teal-subtle',
  BOOKED: 'border-line bg-line text-ink-2',
  YOURS: 'border-info bg-info-subtle text-info',
  HELD: 'border-hold-border bg-hold-subtle text-hold-text',
  HELD_BY_YOU: 'border-hold bg-hold-subtle text-hold-text ring-1 ring-hold',
  LOCKED: 'border-line-strong bg-subtle text-ink-2',
  LOCKED_BY_YOU: 'border-primary bg-primary text-white',
  EXPIRED: 'border-line bg-subtle text-ink-3 opacity-60',
};

function sub(s: Slot, selected: boolean): string {
  switch (s.state) {
    case 'AVAILABLE':
      return selected ? 'Selected' : fmtMvr(s.priceMvr);
    case 'BOOKED':
      return selected ? `Waitlist · you'd be #${s.waitlistCount + 1}` : s.waitlistCount ? `Full · ${s.waitlistCount} waiting` : 'Full · waitlist';
    case 'YOURS':
      return 'Your booking';
    case 'HELD':
      return 'Held for waitlist';
    case 'HELD_BY_YOU':
      return 'Your hold';
    case 'LOCKED':
      return 'In checkout';
    case 'LOCKED_BY_YOU':
      return 'Selected';
    case 'EXPIRED':
      return 'Past';
  }
}

export function SlotMatrix({ slots: all, selected, onSelect, large = false }: { slots: Slot[]; selected: string | null; onSelect: (s: Slot) => void; large?: boolean }) {
  const t = useT();
  // Times that have already passed are folded into one line so the open times are what you see first.
  const [showPast, setShowPast] = useState(false);
  const pastCount = all.filter((s) => s.state === 'EXPIRED').length;
  const slots = showPast ? all : all.filter((s) => s.state !== 'EXPIRED');
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const enabled = (s: Slot) => !(s.state === 'EXPIRED' || s.state === 'LOCKED' || s.state === 'YOURS' || s.state === 'HELD');
  // Roving tabindex: one tab stop for the whole grid, arrow keys move inside it.
  const selIdx = slots.findIndex((s) => s.start === selected && enabled(s));
  const firstOn = slots.findIndex(enabled);
  const [cursor, setCursor] = useState<number | null>(null);
  const active = cursor !== null && slots[cursor] && enabled(slots[cursor]!) ? cursor : selIdx >= 0 ? selIdx : firstOn;
  const move = (from: number, dir: 1 | -1, step: number) => {
    let i = from + dir * step;
    while (i >= 0 && i < slots.length && !enabled(slots[i]!)) i += dir * (step === 1 ? 1 : step);
    if (i < 0 || i >= slots.length) return;
    setCursor(i);
    refs.current[i]?.focus();
  };
  const onKey = (e: React.KeyboardEvent, i: number) => {
    const k = e.key;
    if (k === 'ArrowRight' || k === 'ArrowLeft') move(i, (k === 'ArrowRight') === (document.documentElement.dir !== 'rtl') ? 1 : -1, 1);
    else if (k === 'ArrowDown') move(i, 1, 3);
    else if (k === 'ArrowUp') move(i, -1, 3);
    else if (k === 'Home') move(-1, 1, 1);
    else if (k === 'End') move(slots.length, -1, 1);
    else return;
    e.preventDefault();
  };
  return (
    <div className="flex flex-col gap-1.5">
      {pastCount > 0 && (
        <button type="button" onClick={() => setShowPast((v) => !v)} aria-expanded={showPast} className="flex h-9 items-center justify-between rounded-md border border-dashed border-line-strong px-3 text-[13px] text-ink-2 hover:bg-subtle">
          <span>{showPast ? t('Hide times that have passed') : `${pastCount} ${t('earlier times have passed')}`}</span>
          <Icon name="chevronDown" size={14} className={showPast ? 'rotate-180' : ''} />
        </button>
      )}
    <div role="listbox" aria-label={t('Time slots')} className="grid grid-cols-3 gap-1.5">
      {slots.map((s, i) => {
        const isSel = selected === s.start;
        const key = isSel && (s.state === 'AVAILABLE' || s.state === 'LOCKED_BY_YOU') ? 'SELECTED' : s.state === 'BOOKED' ? 'WAITLIST' : s.state;
        const disabled = !enabled(s);
        return (
          <button
            key={s.start}
            ref={(el) => {
              refs.current[i] = el;
            }}
            role="option"
            aria-selected={isSel}
            disabled={disabled}
            tabIndex={i === active ? 0 : -1}
            onFocus={() => setCursor(i)}
            onKeyDown={(e) => onKey(e, i)}
            onClick={() => onSelect(s)}
            className={`tnum flex ${large ? 'min-h-[68px]' : 'min-h-[54px]'} flex-col justify-center rounded-md border px-3 text-left transition-colors disabled:cursor-not-allowed ${STYLE[key]} ${
              isSel && s.state === 'BOOKED' ? 'border-2 border-solid border-teal bg-teal-subtle' : ''
            }`}
          >
            <span className={`flex items-center justify-between font-medium ${large ? 'text-base' : 'text-sm'}`}>
              {s.label}
              {isSel && <Icon name="check" size={14} />}
              {(s.state === 'LOCKED' || s.state === 'HELD') && <Icon name="lock" size={13} />}
              {s.state === 'HELD_BY_YOU' && <Icon name="clock" size={13} />}
            </span>
            <span className={`truncate font-medium opacity-90 ${large ? 'text-[13px]' : 'text-xs'}`}>{t(sub(s, isSel))}</span>
          </button>
        );
      })}
    </div>
    </div>
  );
}

export function SlotLegend() {
  const t = useT();
  const item = (cls: string, label: string) => (
    <span className="flex items-center gap-1.5">
      <span className={`inline-block size-2.5 rounded-sm ${cls}`} />
      {t(label)}
    </span>
  );
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-ink-2">
      {item('border border-ink-3', 'Open')}
      {item('bg-primary', 'Selected')}
      {item('bg-hold', 'Held')}
      {item('bg-line-strong', 'Locked / booked')}
      {item('border border-dashed border-teal-accent', 'Waitlist')}
    </div>
  );
}
