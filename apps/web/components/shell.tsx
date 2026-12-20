
import Link from '@/components/link';
import { usePathname, useRouter } from '@/lib/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import useSWR, { useSWRConfig } from 'swr';
import { api } from '@/lib/api';
import { ISLAND_LABEL, localDate } from '@/lib/format';
import type { Island, Me, Sport, WaitlistEntry } from '@/lib/types';
import { Icon, LogoMark, type IconName } from './icons';
import { DemoBar } from './demo-guide';
import { StreamProvider, useFilters, useStream, useToast } from './providers';
import { Modal } from './ui';
import { useLang, useT } from '@/lib/i18n';
import { useOnline } from '@/lib/online';

interface NavItem {
  href: string;
  label: string;
  icon: IconName;
  key: string;
  admin?: boolean;
}
const NAV: NavItem[] = [
  { href: '/', label: 'Discover', icon: 'compass', key: 'd' },
  { href: '/bookings', label: 'My Bookings', icon: 'calendarCheck', key: 'b' },
  { href: '/waitlists', label: 'Waitlists', icon: 'hourglass', key: 'w' },
  { href: '/admin', label: 'Operations hub', icon: 'chart', key: 'a', admin: true },
];
const SETTINGS: NavItem = { href: '/settings', label: 'Settings', icon: 'sliders', key: 's' };

export const SHORTCUTS: [string, string][] = [
  ['g then d', 'Discover'],
  ['g then b', 'My Bookings'],
  ['g then w', 'Waitlists'],
  ['g then a', 'Operations hub (admins)'],
  ['g then c', 'Check-in & audit (admins)'],
  ['g then s', 'Settings'],
  ['/', 'Search courts'],
  ['[', 'Collapse or expand the menu'],
  ['1 / 2', 'Choose 60 or 90 minutes (Discover)'],
  ['?', 'Show keyboard shortcuts'],
  ['Esc', 'Close dialogs and drawers'],
];

function isActive(path: string, href: string) {
  if (href === '/') return path === '/';
  if (href === '/admin') return path === '/admin';
  return path.startsWith(href);
}

function useMedia(q: string) {
  const [m, setM] = useState(() => (typeof window !== 'undefined' ? window.matchMedia(q).matches : true));
  useEffect(() => {
    const mq = window.matchMedia(q);
    const on = () => setM(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [q]);
  return m;
}

function Rail({ me, collapsed, onToggle, offers }: { me: Me; collapsed: boolean; onToggle: () => void; offers: number }) {
  const path = usePathname();
  const router = useRouter();
  const { mutate } = useSWRConfig();
  const t = useT();
  const isAdmin = me.role !== 'USER';
  const link = (n: NavItem, badge?: ReactNode) => {
    const on = isActive(path, n.href);
    return (
      <Link
        key={n.href}
        href={n.href}
        aria-current={on ? 'page' : undefined}
        title={collapsed ? t(n.label) : undefined}
        className={`flex h-10 items-center gap-2.5 rounded-md text-sm font-medium transition-colors ${collapsed ? 'justify-center' : 'px-3'} ${
          on ? 'bg-nav-active text-white ring-1 ring-accent/40 ring-inset' :'text-[#CBD5E1] hover:bg-nav-hover hover:text-white'
        }`}
      >
        <Icon name={n.icon} className={on ? 'text-accent' : ''} />
        {!collapsed && <span className="flex-1">{t(n.label)}</span>}
        {!collapsed && badge}
      </Link>
    );
  };
  const logout = async () => {
    await api('/api/auth/logout', { method: 'POST' });
    await mutate(() => true, undefined, { revalidate: false }); // drop every cached response from this session
    router.replace('/login');
  };
  return (
    <nav
      aria-label="Main"
      className={`sticky top-0 hidden h-dvh shrink-0 flex-col gap-1 border-r border-nav-hover bg-nav py-5 md:flex ${collapsed ? 'w-[72px] items-stretch px-3.5' : 'w-60 px-3'}`}
    >
      <div className={`flex items-center gap-2.5 pb-5 ${collapsed ? 'justify-center' : 'pl-1.5'}`}>
        <LogoMark />
        {!collapsed && (
          <>
            <span className="text-base font-semibold text-white">CourtPulse</span>
            <span className="rounded bg-nav-hover px-1.5 py-px text-[11px] font-semibold tracking-wide text-accent">MV</span>
            <span className="flex-1" />
          </>
        )}
        {!collapsed && (
          <button onClick={onToggle} aria-label="Collapse menu ([)" className="flex size-7 items-center justify-center rounded-md border border-nav-hover text-[#94A3B8] hover:text-white">
            <Icon name="panel" size={16} />
          </button>
        )}
      </div>
      {collapsed && (
        <button onClick={onToggle} aria-label="Expand menu ([)" className="mb-2 flex h-8 items-center justify-center rounded-md border border-nav-hover text-[#94A3B8] hover:text-white">
          <Icon name="panel" size={16} />
        </button>
      )}
      {isAdmin && (
        <>
          {!collapsed && <p className="px-3 pb-1.5 text-[11px] font-semibold tracking-wide text-[#94A3B8] uppercase">Manage</p>}
          {link(NAV[3]!)}
        </>
      )}
      {!collapsed ? (
        <p className={`px-3 pb-1.5 text-[11px] font-semibold tracking-wide text-[#94A3B8] uppercase ${isAdmin ? 'pt-4' : ''}`}>{isAdmin ? 'Book courts' : 'Player'}</p>
      ) : (
        isAdmin && <div className="mx-1 my-2 h-px bg-nav-hover" />
      )}
      {link(NAV[0]!)}
      {link(NAV[1]!)}
      {link(
        NAV[2]!,
        offers > 0 ? <span className="tnum rounded-full bg-hold px-2 py-px text-xs font-semibold text-nav">{offers} offer{offers > 1 ? 's' : ''}</span> : undefined,
      )}
      <div aria-hidden="true" className={`pointer-events-none min-h-0 flex-1 ${collapsed ? '' : 'court-lines'}`} />
      {link(SETTINGS)}
      <div className="my-2 h-px bg-nav-hover" />
      <div className={`flex items-center gap-2.5 p-1.5 ${collapsed ? 'justify-center' : ''}`}>
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-teal text-xs font-semibold text-white">
          {me.name
            .split(' ')
            .map((s) => s[0])
            .slice(0, 2)
            .join('')}
        </span>
        {!collapsed && (
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-medium text-white">{me.name}</p>
            <p className="truncate text-xs text-[#94A3B8]">{me.role === 'USER' ? 'Player' : me.role === 'ADMIN' ? 'Facility admin' : 'Super admin'}</p>
          </div>
        )}
        {!collapsed && (
          <button onClick={logout} aria-label={t('Sign out')} className="flex size-8 items-center justify-center rounded-md text-[#94A3B8] hover:bg-nav-hover hover:text-white">
            <Icon name="logout" size={16} />
          </button>
        )}
      </div>
    </nav>
  );
}

function SyncPill() {
  const { status, lastSyncAt } = useStream();
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const ago = lastSyncAt ? Math.max(0, Math.round((Date.now() - lastSyncAt) / 1000)) : null;
  const agoText = ago == null ? '' : ago < 60 ? `${ago}s ago` : `${Math.floor(ago / 60)}m ago`;
  const style =
    status === 'live'
      ? 'border-primary-border bg-primary-subtle text-primary'
      : status === 'connecting'
        ? 'border-hold-border bg-hold-subtle text-hold-text'
        : 'border-conflict-border bg-conflict-subtle text-conflict-text';
  const dot = status === 'live' ? 'bg-accent' : status === 'connecting' ? 'bg-hold' : 'bg-conflict';
  const label = status === 'live' ? 'Live' : status === 'connecting' ? 'Connecting…' : 'Reconnecting…';
  const hint = status === 'live' ? 'Availability updates as it changes' : status === 'connecting' ? 'Connecting to live updates' : 'Live updates dropped. Checking again every 15 seconds.';
  return (
    <div role="status" aria-live="polite" title={hint} className={`flex h-7 items-center gap-1.5 rounded-full border pr-2.5 pl-2.5 text-xs font-medium whitespace-nowrap sm:pr-3 ${status === 'live' ? 'max-sm:hidden' : ''} ${style}`}>
      <span className={`size-2 shrink-0 rounded-full ${dot} ${status === 'live' ? 'shadow-[0_0_0_3px_rgba(16,185,129,0.25)]' : ''}`} />
      <span className="max-sm:sr-only">{label}</span>
      {status === 'live' && agoText && <span className="tnum text-ink-2 max-xl:sr-only">{agoText}</span>}
    </div>
  );
}

const ISLANDS: { v: Island | null; label: string; short: string }[] = [
  { v: null, label: 'All islands', short: 'All' },
  { v: 'MALE', label: ISLAND_LABEL.MALE, short: 'Malé' },
  { v: 'HULHUMALE_1', label: ISLAND_LABEL.HULHUMALE_1, short: 'Hulhumalé 1' },
  { v: 'HULHUMALE_2', label: ISLAND_LABEL.HULHUMALE_2, short: 'Hulhumalé 2' },
];
const SPORTS: { v: Sport | null; label: string }[] = [
  { v: null, label: 'All' },
  { v: 'FUTSAL', label: 'Futsal' },
  { v: 'BADMINTON', label: 'Badminton' },
  { v: 'TURF_FOOTBALL', label: 'Turf Football' },
];

function DateRange() {
  const f = useFilters();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);
  const fmt = (d: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));
  const preset = (from: number, to: number) => f.set({ from: localDate(new Date(), from), to: localDate(new Date(), to) });
  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="dialog"
        className="tnum flex h-9 items-center gap-2 rounded-md border border-line-strong bg-card px-2.5 text-sm font-medium hover:bg-subtle"
      >
        <Icon name="calendar" size={16} className="text-ink-2" />
        {f.from === f.to ? fmt(f.from) : `${fmt(f.from)} – ${fmt(f.to)}`}
        <Icon name="chevronDown" size={16} className="text-ink-3" />
      </button>
      {open && (
        <div role="dialog" aria-label="Date range" className="absolute top-11 right-0 z-50 flex w-[280px] flex-col gap-3 rounded-lg border border-line bg-card p-3 shadow-xl">
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1 text-xs font-medium text-ink-2">
              From
              <input
                type="date"
                value={f.from}
                min={localDate()}
                max={localDate(new Date(), 13)}
                onChange={(e) => e.target.value && f.set({ from: e.target.value, to: e.target.value > f.to ? e.target.value : f.to })}
                className="tnum h-9 rounded-md border border-line-strong px-2 text-[13px] text-ink"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium text-ink-2">
              To
              <input
                type="date"
                value={f.to}
                min={f.from}
                max={localDate(new Date(), 13)}
                onChange={(e) => e.target.value && f.set({ to: e.target.value })}
                className="tnum h-9 rounded-md border border-line-strong px-2 text-[13px] text-ink"
              />
            </label>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {[
              ['Today', 0, 0],
              ['Next 7 days', 0, 6],
              ['Next 14 days', 0, 13],
            ].map(([label, a, b]) => (
              <button key={label as string} onClick={() => preset(a as number, b as number)} className="rounded-full border border-line-strong px-2.5 py-1 text-xs font-medium hover:bg-subtle">
                {label}
              </button>
            ))}
          </div>
          <p className="text-[11px] text-ink-2">Bookings open 14 days ahead. Discover shows up to 7 days at a time.</p>
        </div>
      )}
    </div>
  );
}

function LangToggle() {
  const { lang, setLang } = useLang();
  return (
    <button
      onClick={() => setLang(lang === 'en' ? 'dv' : 'en')}
      aria-label={lang === 'en' ? 'Switch language to Dhivehi (preview)' : 'Switch language to English'}
      title={lang === 'en' ? 'Dhivehi (preview)' : 'English'}
      className="flex h-9 items-center gap-1.5 rounded-md border border-line-strong bg-card px-2.5 text-[13px] font-medium text-ink-2 hover:text-ink"
    >
      <Icon name="globe" size={16} />
      <span className="max-sm:sr-only">{lang === 'en' ? 'ދިވެހި' : 'EN'}</span>
    </button>
  );
}

function TopBar({ onToggleRail }: { onToggleRail: () => void }) {
  const f = useFilters();
  const t = useT();
  const path = usePathname();
  // Island, sport, date and Near Me only mean something while browsing courts.
  const browsing = path === '/';
  // Other pages have nothing to filter: language and sync status live in the demo bar instead of a row of their own.
  if (!browsing) return null;
  return (
    <header className="z-30 flex flex-wrap items-center gap-x-2 gap-y-2 border-b border-line bg-card/95 px-4 py-2.5 backdrop-blur md:sticky md:top-0 md:min-h-16 md:py-3 lg:px-5">
      <button onClick={onToggleRail} aria-label="Toggle menu" className="hidden size-8 items-center justify-center rounded-md border border-line text-ink-2 hover:bg-subtle">
        <Icon name="panel" size={18} />
      </button>
      <div role="radiogroup" aria-label="Island" className="flex max-w-full items-center gap-0.5 overflow-x-auto rounded-lg bg-canvas p-[3px] pl-2">
        <Icon name="pin" size={16} className="mr-1 text-ink-2" />
        {ISLANDS.map((i) => (
          <button
            key={i.short}
            role="radio"
            aria-checked={f.island === i.v}
            title={i.label}
            onClick={() => f.set({ island: i.v })}
            className={`rounded-md px-2 py-1 text-[13px] font-medium whitespace-nowrap ${f.island === i.v ? 'bg-card text-ink shadow-sm' : 'text-ink-2 hover:text-ink'} ${
              i.v === null ? 'hidden 2xl:block' : ''
            }`}
          >
            {t(i.short)}
          </button>
        ))}
      </div>
      <div aria-label="Sport" role="group" className="flex max-w-full gap-1.5 overflow-x-auto max-sm:pb-0.5 sm:flex-wrap">
        {SPORTS.map((s) => {
          const on = f.sport === s.v;
          return (
            <button
              key={s.label}
              aria-pressed={on}
              onClick={() => f.set({ sport: s.v })}
              className={`flex h-8 items-center gap-1 rounded-full border px-3 text-[13px] font-medium whitespace-nowrap ${
                on ? 'border-primary bg-primary-subtle text-primary' : 'border-line-strong bg-card text-ink-2 hover:border-ink-3 hover:text-ink'
              }`}
            >
              {on && <Icon name="check" size={14} />}
              {t(s.label)}
            </button>
          );
        })}
      </div>
      <div className="hidden flex-1 sm:block" />
      <DateRange />
      <button
        role="switch"
        aria-checked={f.nearMe}
        onClick={f.toggleNearMe}
        title={f.geoError ?? 'Sort and filter by distance from you'}
        className={`flex h-9 items-center gap-2 rounded-md border px-2.5 text-[13px] font-medium ${
          f.nearMe ? 'border-primary-border bg-primary-subtle text-primary' : 'border-line-strong bg-card text-ink-2'
        }`}
      >
        <Icon name="locate" size={16} />
        <span className="max-[400px]:sr-only">{t('Near Me')}</span>
        {f.nearMe && <Icon name="check" size={14} className="min-[401px]:hidden" />}
        <span className={`relative inline-block h-4 w-7 rounded-full max-[400px]:hidden ${f.nearMe ? 'bg-primary' : 'bg-line-strong'}`}>
          <span className={`absolute top-0.5 size-3 rounded-full bg-white transition-all ${f.nearMe ? 'left-3.5' : 'left-0.5'}`} />
        </span>
      </button>
      <LangToggle />
      <SyncPill />
    </header>
  );
}

function MobileNav({ me, offers }: { me: Me; offers: number }) {
  const path = usePathname();
  const t = useT();
  const items = [NAV[0]!, NAV[1]!, NAV[2]!, me.role === 'USER' ? SETTINGS : NAV[3]!];
  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-40 grid h-16 grid-cols-4 border-t border-line bg-card md:hidden">
      {items.map((n) => {
        const on = isActive(path, n.href);
        return (
          <Link key={n.href} href={n.href} aria-current={on ? 'page' : undefined} className={`relative flex flex-col items-center justify-center gap-0.5 text-[11px] ${on ? 'font-semibold text-primary' : 'font-medium text-ink-2'}`}>
            <Icon name={n.icon} size={22} />
            {t(n.label)}
            {n.href === '/waitlists' && offers > 0 && <span className="absolute top-2 left-[56%] size-2 rounded-full bg-hold" />}
          </Link>
        );
      })}
    </nav>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { data, error, isLoading } = useSWR<{ user: Me }>('/api/auth/me');
  const router = useRouter();
  useEffect(() => {
    if (error) router.replace('/login');
  }, [error, router]);
  if (isLoading || !data) {
    return (
      <div className="flex h-dvh items-center justify-center text-sm text-ink-2" aria-busy="true">
        Loading CourtPulse…
      </div>
    );
  }
  return (
    <StreamProvider key={data.user.id}>
      <SignedInShell me={data.user}>{children}</SignedInShell>
    </StreamProvider>
  );
}

function SignedInShell({ me, children }: { me: Me; children: ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const toast = useToast();
  const { mutate } = useSWRConfig();
  const stream = useStream();
  const { data: wl } = useSWR<{ entries: WaitlistEntry[] }>('/api/waitlist', { refreshInterval: stream.status === 'live' ? 0 : 15000 });
  // Rail: expanded above 1400px, icon rail from 768px to 1399px, bottom tab bar below 768px. [ toggles within the current band.
  const wide = useMedia('(min-width: 1401px)');
  const [forced, setForced] = useState<boolean | null>(null);
  useEffect(() => setForced(null), [wide]);
  const collapsed = forced ?? !wide;
  const [help, setHelp] = useState(false);
  const online = useOnline();
  const pending = useRef<string | null>(null);

  const toggle = () => setForced(!collapsed);

  // Live waitlist offers from SSE.
  useEffect(
    () =>
      stream.onUser((e) => {
        if (e.kind === 'WAITLIST_OFFER') toast({ kind: 'hold', title: 'A cancelled slot opened for you', body: 'Claim it on Waitlists before the hold runs out.' });
        if (e.kind === 'BOOKING_NO_SHOW') toast({ kind: 'info', title: 'A booking was marked as a no-show', body: 'You did not check in on time. No-shows lower your waitlist priority.' });
        if (e.kind === 'WAITLIST_OFFER_EXPIRED') toast({ kind: 'info', title: 'Your hold expired', body: 'The slot moved to the next player.' });
        void mutate('/api/waitlist');
        void mutate('/api/bookings');
      }),
    [stream, toast, mutate],
  );

  // Keyboard shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (pending.current === 'g') {
        pending.current = null;
        if (e.key === 'c' && me.role !== 'USER') {
          e.preventDefault();
          router.push('/admin?tab=checkin');
          return;
        }
        const target = [...NAV, SETTINGS].find((n) => n.key === e.key);
        if (target) {
          e.preventDefault();
          router.push(target.href);
        }
        return;
      }
      if (e.key === 'g') {
        pending.current = 'g';
        setTimeout(() => (pending.current = null), 1200);
      } else if (e.key === '?') setHelp(true);
      else if (e.key === '[') toggle();
      else if (e.key === '/') {
        const el = document.getElementById('court-search');
        if (el) {
          e.preventDefault();
          el.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [router, me.role]);

  const offers = wl?.entries.filter((e) => e.status === 'OFFERED').length ?? 0;
  return (
    <div className="flex min-h-dvh">
      <Rail me={me} collapsed={collapsed} onToggle={toggle} offers={offers} />
      <div className="flex min-w-0 flex-1 flex-col pb-16 md:pb-0">
        <DemoBar
          role={me.role}
          email={me.email}
          trailing={
            path !== '/' && (
              <>
                <LangToggle />
                <SyncPill />
              </>
            )
          }
        />
        {!online && (
          <div role="status" className="flex items-center gap-2 border-b border-hold-border bg-hold-subtle px-4 py-2 text-[13px] font-medium text-hold-text lg:px-5">
            <Icon name="alert" size={16} />
            <span>You’re offline. You can browse what’s loaded, but booking and joining waitlists are paused until you reconnect.</span>
          </div>
        )}
        <TopBar onToggleRail={toggle} />
        <main id="main" tabIndex={-1} className="flex-1 p-4 outline-none lg:p-5">
          {children}
        </main>
      </div>
      <MobileNav me={me} offers={offers} />
      <Modal open={help} onClose={() => setHelp(false)} label="Keyboard shortcuts" className="w-[440px] max-w-[calc(100vw-2rem)]">
        <div className="p-5">
          <div className="mb-3 flex items-center gap-2">
            <Icon name="keyboard" />
            <h2 className="flex-1 text-base font-semibold">Keyboard shortcuts</h2>
            <button onClick={() => setHelp(false)} aria-label="Close" className="flex size-8 items-center justify-center rounded-md hover:bg-canvas">
              <Icon name="x" size={16} />
            </button>
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
            {SHORTCUTS.map(([k, v]) => (
              <div key={k} className="contents">
                <dt>
                  <kbd className="rounded border border-line-strong bg-subtle px-1.5 py-0.5 font-mono text-xs">{k}</kbd>
                </dt>
                <dd className="text-ink-2">{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      </Modal>
    </div>
  );
}
