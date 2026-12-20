
import { useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Icon } from './icons';
import { T } from '@/lib/i18n';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'hold';
const VARIANT: Record<Variant, string> = {
  primary: 'bg-primary text-white hover:bg-primary-hover disabled:bg-line disabled:text-ink-2',
  secondary: 'border border-line-strong bg-card text-ink hover:bg-subtle disabled:text-ink-2 disabled:border-line',
  ghost: 'text-ink-2 hover:bg-canvas hover:text-ink',
  danger: 'border border-conflict-border bg-card text-conflict-text hover:bg-conflict-subtle',
  hold: 'bg-hold text-ink hover:bg-hold-text hover:text-white',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg' }) {
  const s = size === 'sm' ? 'h-8 px-3 text-[13px]' : size === 'lg' ? 'h-11 px-5 text-sm font-semibold' : 'h-9 px-3.5 text-sm';
  return (
    <button
      className={`inline-flex items-center justify-center gap-2 rounded-md font-medium transition-colors disabled:cursor-not-allowed ${s} ${VARIANT[variant]} ${className}`}
      {...rest}
    />
  );
}

const STATUS: Record<string, [string, string, string]> = {
  CONFIRMED: ['bg-primary-subtle text-primary', 'bg-accent', 'Confirmed'],
  CHECKED_IN: ['bg-info-subtle text-info', 'bg-info', 'Checked in'],
  CANCELLED: ['bg-line text-ink-2', 'bg-ink-3', 'Cancelled'],
  HELD: ['bg-hold-subtle text-hold-text', 'bg-hold', 'Held'],
  OFFERED: ['bg-hold text-ink', 'bg-ink', 'Offer'],
  WAITING: ['bg-teal-subtle text-teal', 'bg-teal-accent', 'Waitlisted'],
  EXPIRED: ['bg-conflict-subtle text-conflict-text', 'bg-conflict', 'Expired'],
  NO_SHOW: ['bg-conflict-subtle text-conflict-text', 'bg-conflict', 'No-show'],
  DECLINED: ['bg-line text-ink-2', 'bg-ink-3', 'Declined'],
  CLAIMED: ['bg-primary-subtle text-primary', 'bg-accent', 'Claimed'],
  FULFILLED_ELSEWHERE: ['bg-line text-ink-2', 'bg-ink-3', 'Booked elsewhere'],
  PENDING: ['bg-info-subtle text-info', 'bg-info', 'Pending'],
  APPROVED: ['bg-primary-subtle text-primary', 'bg-accent', 'Approved'],
  DISMISSED: ['bg-line text-ink-2', 'bg-ink-3', 'Dismissed'],
};

export function StatusBadge({ status, label }: { status: string; label?: ReactNode }) {
  const [cls, dot, text] = STATUS[status] ?? ['bg-line text-ink-2', 'bg-ink-3', status];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${cls}`}>
      <span className={`size-1.5 rounded-full ${dot}`} />
      {label ?? <T>{text}</T>}
    </span>
  );
}

export function Card({ className = '', children }: { className?: string; children: ReactNode }) {
  return <section className={`rounded-[10px] border border-line bg-card shadow-[0_1px_2px_rgba(15,23,42,0.06)] ${className}`}>{children}</section>;
}

export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  label,
  size = 'md',
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  size?: 'sm' | 'md';
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-md bg-canvas p-0.5">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={String(o.value)}
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.value)}
            className={`tnum rounded ${size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3 py-1.5 text-[13px]'} font-medium ${on ? 'bg-card text-ink shadow-sm' : 'text-ink-2 hover:text-ink'}`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** Accessible modal dialog using the native <dialog> element (focus trap + Esc for free). */
export function Modal({ open, onClose, label, children, className = '' }: { open: boolean; onClose: () => void; label: string; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-label={label}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      className={`m-auto rounded-2xl bg-card p-0 shadow-2xl backdrop:bg-ink/55 ${className}`}
    >
      {open && children}
    </dialog>
  );
}

export function Drawer({ open, onClose, label, children, width = 400 }: { open: boolean; onClose: () => void; label: string; children: ReactNode; width?: number }) {
  return (
    <aside
      aria-label={label}
      aria-hidden={!open}
      className={`flex shrink-0 flex-col overflow-hidden rounded-[10px] border border-line bg-card shadow-[0_4px_12px_-2px_rgba(15,23,42,0.08)] ${open ? '' : 'hidden'}`}
      style={{ width: '100%', maxWidth: width }}
    >
      <div className="flex justify-end px-2 pt-2">
        <button onClick={onClose} aria-label={`Close ${label}`} className="flex size-8 items-center justify-center rounded-md text-ink-2 hover:bg-canvas">
          <Icon name="x" size={16} />
        </button>
      </div>
      {children}
    </aside>
  );
}

export function Empty({ title, body, action }: { title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
      <p className="text-sm font-semibold">{title}</p>
      {body && <p className="max-w-sm text-[13px] text-ink-2">{body}</p>}
      {action}
    </div>
  );
}

export function LoadError({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-2 px-6 py-10 text-center">
      <p className="text-sm font-semibold">Couldn’t load {what}</p>
      <p className="max-w-sm text-[13px] text-ink-2">Check your connection, then try again. Nothing you booked has changed.</p>
      <button onClick={onRetry} className="mt-1 h-9 rounded-md border border-line-strong px-3 text-[13px] font-medium hover:bg-subtle">
        Try again
      </button>
    </div>
  );
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`animate-pulse rounded-md bg-line/70 ${className}`} />;
}
