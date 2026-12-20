
// Demo-only chrome: a slim bar with the signed-in role, a role switcher, a guided checklist and a reset.
import { useRouter } from '@/lib/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useSWRConfig } from 'swr';
import { api } from '@/lib/api';
import { DEMO_ACCOUNTS, demoProgress, resetDemo } from '@/lib/demo';
import { REAL } from '@/lib/mode';
import { Icon, type IconName } from './icons';
import { useToast } from './providers';
import { Button, Modal } from './ui';
import { T } from '@/lib/i18n';

interface Scenario {
  facility: string;
  slot: string;
  steps: { title: string; detail: string }[];
  counts: { attempts: number; booked: number; blocked: number; offers: number; noShows: number; suggestions: number };
}

type Role = 'USER' | 'ADMIN' | 'SUPER_ADMIN';
export const ROLE_LABEL: Record<Role, string> = { USER: 'Player', ADMIN: 'Facility admin', SUPER_ADMIN: 'Super admin' };
/** Each region has its own facility admin, so the account name says which region. */
export const acctLabel = (a: { role: Role; region: string | null }) => (a.role === 'ADMIN' && a.region ? `${ROLE_LABEL.ADMIN} · ${a.region}` : ROLE_LABEL[a.role]);

interface Step {
  id: string;
  title: string;
  hint: string;
  go: string;
  goLabel: string;
}

export const STEPS: Record<Role, Step[]> = {
  USER: [
    { id: 'booked', title: 'Book a court', hint: 'Open a court, tap an open time slot, then press Book slot.', go: '/', goLabel: 'Discover' },
    { id: 'pass-opened', title: 'Show your QR pass', hint: 'Close the pass that pops up after booking, then open a booking and press Show QR pass. The code refreshes every minute.', go: '/bookings', goLabel: 'My Bookings' },
    { id: 'waitlist-joined', title: 'Join a waitlist', hint: 'Open a court and tap a slot marked “Full · waitlist”. Pick one that shows #1 (nobody ahead of you), then press Join waitlist.', go: '/', goLabel: 'Discover' },
    { id: 'offer-claimed', title: 'Claim a live offer', hint: 'Stay on any page: about 7 seconds after you join as #1, the holder cancels and an offer appears. Open Waitlists and press Claim slot.', go: '/waitlists', goLabel: 'Waitlists' },
    { id: 'cancelled', title: 'Cancel a booking', hint: 'Cancelling frees the slot and offers it to the next player in line.', go: '/bookings', goLabel: 'My Bookings' },
  ],
  ADMIN: [
    { id: 'heatmap-cell', title: 'Inspect a busy hour', hint: 'Click any cell in the heat map to see each court’s bookings, cancellations and no-shows.', go: '/admin', goLabel: 'Operations hub' },
    { id: 'forecast-run', title: 'Re-run the forecast', hint: 'Open the Forecast tab, press Re-run and check the model’s MAE and RMSE.', go: '/admin?tab=forecast', goLabel: 'Forecast tab' },
    { id: 'price-decided', title: 'Decide on a price change', hint: 'Pricing is advisory: approve or dismiss a suggestion on the Pricing suggestions tab.', go: '/admin?tab=pricing', goLabel: 'Pricing tab' },
    { id: 'checked-in', title: 'Check in a player', hint: 'On Check-in & audit, press “Use a sample pass” to scan a player who is arriving now.', go: '/admin?tab=checkin', goLabel: 'Check-in tab' },
    { id: 'catalog-changed', title: 'Add or edit a court', hint: 'On the Facilities & courts tab, press Add court (or Edit on one), set the rate and hours, then save. Players see it straight away.', go: '/admin?tab=catalog', goLabel: 'Courts tab' },
    { id: 'audit-verified', title: 'Verify the audit log', hint: 'Every change is hash-chained. On Check-in & audit, press Verify now to check nothing was altered.', go: '/admin?tab=checkin', goLabel: 'Check-in tab' },
  ],
  SUPER_ADMIN: [
    { id: 'facility-switched', title: 'Switch facility', hint: 'You can see every facility in both regions. Pick another one from the Facility menu.', go: '/admin', goLabel: 'Operations hub' },
    { id: 'heatmap-cell', title: 'Inspect a busy hour', hint: 'Click a heat-map cell to drill into each court.', go: '/admin', goLabel: 'Operations hub' },
    { id: 'pricing-generated', title: 'Generate pricing suggestions', hint: 'On the Pricing suggestions tab, ask for fresh suggestions from the last 8 weeks of bookings.', go: '/admin?tab=pricing', goLabel: 'Pricing tab' },
    { id: 'checked-in', title: 'Check in a player', hint: 'On the Check-in & audit tab, use a sample pass at any facility.', go: '/admin?tab=checkin', goLabel: 'Check-in tab' },
    { id: 'catalog-changed', title: 'Add a facility or court', hint: 'On the Facilities & courts tab, add a facility in either region, or edit a court’s rate and hours.', go: '/admin?tab=catalog', goLabel: 'Courts tab' },
    { id: 'audit-verified', title: 'Verify the audit log', hint: 'On the Check-in & audit tab, check every facility’s hash chain is intact.', go: '/admin?tab=checkin', goLabel: 'Check-in tab' },
  ],
};

export const ROLE_ICON: Record<Role, IconName> = { USER: 'users', ADMIN: 'chart', SUPER_ADMIN: 'shield' };

/** Which guided-tour steps this account has really done. Demo mode reads the in-page backend; real mode asks the server. */
export function useDemoProgress(role: Role) {
  const [done, setDone] = useState<Set<string>>(() => (REAL ? new Set() : demoProgress()));
  const [ready, setReady] = useState(!REAL);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      if (!REAL) return setDone(demoProgress());
      try {
        const r = await api<{ steps: string[] }>('/api/demo/progress');
        if (alive) {
          setDone(new Set(r.steps));
          setReady(true);
        }
      } catch {
        if (alive) setReady(true);
      }
    };
    setReady(!REAL);
    void load();
    const on = () => void load();
    window.addEventListener('cp-demo', on);
    return () => {
      alive = false;
      window.removeEventListener('cp-demo', on);
    };
  }, [role]);
  return { done, ready };
}

export function useSignInAs() {
  const router = useRouter();
  const { mutate } = useSWRConfig();
  return async (email: string, to = '/') => {
    await api('/api/auth/login', { method: 'POST', json: { email } });
    // Drop the previous account's cached data, then load the new account's.
    await mutate(() => true, undefined, { revalidate: false });
    router.replace(to);
    void mutate(() => true);
  };
}

export function DemoBar({ role, email, trailing }: { role: Role; email?: string; trailing?: ReactNode }) {
  const router = useRouter();
  const toast = useToast();
  const { mutate } = useSWRConfig();
  const signInAs = useSignInAs();
  const { done, ready } = useDemoProgress(role);
  const steps = STEPS[role];
  const count = steps.filter((s) => done.has(s.id)).length;
  const [open, setOpen] = useState(false);
  const tourRef = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState(false);
  const [sim, setSim] = useState<Scenario | null>(null);
  const [simBusy, setSimBusy] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  // A finished step gets a short confirmation.
  const seen = useRef(new Set(done));
  useEffect(() => {
    seen.current = new Set(REAL ? [] : demoProgress());
  }, [role]);
  const first = useRef(true);
  useEffect(() => {
    // In real mode the first answer from the server is what was already done: remember it silently.
    if (REAL && ready && first.current) {
      first.current = false;
      seen.current = new Set(done);
      return;
    }
    for (const s of steps)
      if (done.has(s.id) && !seen.current.has(s.id)) {
        seen.current.add(s.id);
        toast({ kind: 'success', title: `Done: ${s.title}`, body: count === steps.length ? 'That’s the full tour for this role. Try another role from the bar at the top.' : undefined });
      }
  }, [done, steps, toast, count, ready]);

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => !menuRef.current?.contains(e.target as Node) && setMenu(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [menu]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !tourRef.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  const next = steps.find((s) => !done.has(s.id));

  return (
    <>
      <div className="flex flex-nowrap items-center gap-x-1.5 border-b border-line bg-card px-2.5 py-1.5 text-[13px] sm:gap-x-3 sm:px-4 lg:px-5">
        <span className="shrink-0 rounded-full bg-primary-subtle px-2 py-0.5 text-xs font-semibold text-primary max-[420px]:hidden"><T>Demo</T></span>
        <div ref={menuRef} className="relative">
          <button onClick={() => setMenu((m) => !m)} aria-expanded={menu} className="flex h-8 whitespace-nowrap items-center gap-1.5 rounded-md border border-line-strong px-2.5 font-medium hover:bg-subtle">
            <Icon name={ROLE_ICON[role]} size={15} />
            <span className="max-sm:sr-only"><T>Viewing as</T>&nbsp;</span>{(() => {
              const acct = DEMO_ACCOUNTS.find((a) => a.email === email) ?? { role, region: null };
              // On a phone the region is spoken but not shown, so the bar stays on one line.
              return acct.region && role === 'ADMIN' ? (
                <>
                  <T>{ROLE_LABEL[role]}</T>
                  <span className="sm:hidden sr-only"> · {acct.region}</span>
                  <span className="max-sm:hidden"> · {acct.region}</span>
                </>
              ) : (
                <T>{acctLabel(acct)}</T>
              );
            })()}
            <Icon name="chevronDown" size={14} />
          </button>
          {menu && (
            <div role="menu" className="absolute top-10 left-0 z-50 flex w-[260px] flex-col gap-0.5 rounded-lg border border-line bg-card p-1.5 shadow-xl">
              {DEMO_ACCOUNTS.map((a) => (
                <button
                  key={a.email}
                  role="menuitem"
                  onClick={async () => {
                    setMenu(false);
                    await signInAs(a.email, a.role === 'USER' ? '/' : '/admin');
                  }}
                  className={`flex items-center gap-2.5 rounded-md px-2.5 py-2 text-left hover:bg-subtle ${a.email === email ? 'bg-primary-subtle' : ''}`}
                >
                  <Icon name={ROLE_ICON[a.role]} size={16} className="text-ink-2" />
                  <span className="flex flex-col">
                    <span className="font-medium"><T>{acctLabel(a)}</T></span>
                    <span className="text-xs text-ink-2">{a.name}</span>
                  </span>
                  {a.email === email && <Icon name="check" size={15} className="ml-auto text-primary" />}
                </button>
              ))}
            </div>
          )}
        </div>
        <div ref={tourRef} className="relative">
          <button onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls="tour-panel" className="flex h-8 shrink-0 items-center gap-2 rounded-md px-2 font-medium whitespace-nowrap text-ink-2 hover:bg-subtle hover:text-ink">
            <Icon name="sparkles" size={15} />
            <span className="max-sm:sr-only"><T>Guided tour</T></span>
            <span className="tnum rounded bg-canvas px-1.5 text-xs">
              {count}/{steps.length}
            </span>
          </button>
          {open && (
            <div id="tour-panel" role="region" aria-label="Guided tour" className="absolute top-10 left-0 z-50 flex w-[min(380px,calc(100vw-1.25rem))] flex-col gap-2 rounded-lg border border-line bg-card p-3 shadow-xl max-sm:fixed max-sm:inset-x-2.5 max-sm:top-14">
              <div className="flex items-center gap-2">
                <h2 className="flex-1 text-sm font-semibold"><T>Guided tour</T></h2>
                <span className="tnum text-xs text-ink-2">{count} of {steps.length} done</span>
                <button onClick={() => setOpen(false)} aria-label="Close guided tour" className="flex size-8 items-center justify-center rounded-md text-ink-2 hover:bg-canvas">
                  <Icon name="x" size={15} />
                </button>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-line" aria-hidden="true">
                <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${(count / steps.length) * 100}%` }} />
              </div>
              <div className="flex flex-col gap-1.5" role="list" aria-label="Guided tour steps">
                {steps.map((st, i) => {
                  const isDone = done.has(st.id);
                  const isNext = st === next;
                  return (
                    <button
                      key={st.id}
                      role="listitem"
                      onClick={() => {
                        setOpen(false);
                        router.push(st.go);
                      }}
                      className={`flex items-start gap-2.5 rounded-md border p-2 text-left ${isDone ? 'border-primary-border bg-primary-subtle' : isNext ? 'border-primary bg-card shadow-sm' : 'border-line bg-card hover:border-line-strong'}`}
                    >
                      <span className={`mt-px flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${isDone || isNext ? 'bg-primary text-white' : 'bg-canvas text-ink-2'}`}>{isDone ? <Icon name="check" size={13} /> : i + 1}</span>
                      <span className="flex min-w-0 flex-col">
                        <span className={`text-[13px] font-semibold ${isDone ? 'text-primary' : ''}`}>
                          {st.title}
                          {isDone && <span className="sr-only"> (done)</span>}
                          {isNext && <span className="ml-1.5 rounded bg-primary-subtle px-1.5 py-px text-[11px] font-semibold text-primary">Next</span>}
                        </span>
                        {!isDone && <span className="text-xs text-ink-2">{st.hint}</span>}
                        {!isDone && <span className="mt-0.5 text-xs font-medium text-teal">Go to {st.goLabel} →</span>}
                      </span>
                    </button>
                  );
                })}
              </div>
              {!next && <p className="text-[13px] text-primary">All done for this role. Switch role above to see what the others can do.</p>}
            </div>
          )}
        </div>
        {next && (
          <button onClick={() => router.push(next.go)} title={next.hint} className="hidden h-8 min-w-0 items-center gap-1 truncate rounded-md px-2 text-ink-2 hover:bg-subtle hover:text-ink xl:flex">
            <span className="text-ink-3">Next:</span> <strong className="truncate font-semibold text-ink">{next.title}</strong> <span aria-hidden="true">→</span>
          </button>
        )}
        <span className="hidden text-ink-3 2xl:inline">Sample data only. Nothing leaves your browser.</span>
        {role !== 'USER' && (
          <button
            disabled={simBusy}
            onClick={async () => {
              setSimBusy(true);
              try {
                setSim(await api<Scenario>('/api/admin/demo/simulate-friday', { method: 'POST', json: {} }));
                await mutate(() => true);
              } catch (err) {
                toast({ kind: 'error', title: 'Could not run the scenario', body: err instanceof Error ? err.message : '' });
              } finally {
                setSimBusy(false);
              }
            }}
            title="Runs a busy Friday evening through the real booking, waitlist, audit and pricing code"
            className="flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-line-strong px-2.5 font-medium whitespace-nowrap hover:bg-subtle disabled:opacity-60"
          >
            <Icon name="calendarCheck" size={15} />
            <span className="max-sm:sr-only">{simBusy ? <T>Simulating…</T> : <T>Simulate busy Friday</T>}</span>
          </button>
        )}
        {trailing && <div className="ml-auto flex items-center gap-1.5 sm:gap-2">{trailing}</div>}
        <button
          onClick={async () => {
            if (REAL) {
              await api('/api/demo/reset', { method: 'POST' });
              first.current = true;
              window.dispatchEvent(new CustomEvent('cp-demo', { detail: 'reset' }));
            } else resetDemo();
            await mutate(() => true);
            toast({ kind: 'info', title: 'Demo reset', body: 'Sample data and tour progress are back to the start.' });
          }}
          className={`${trailing ? '' : 'ml-auto'} flex h-8 min-w-10 items-center justify-center gap-1.5 rounded-md px-2 font-medium text-ink-2 hover:bg-subtle hover:text-ink`}
        >
          <Icon name="refresh" size={15} />
          <span className="max-sm:sr-only"><T>Reset</T></span>
        </button>
      </div>
      <Modal open={!!sim} onClose={() => setSim(null)} label="Busy Friday scenario result" className="w-[min(520px,calc(100vw-24px))]">
        {sim && (
          <div className="flex flex-col gap-4 p-5">
            <div>
              <h2 className="text-lg font-semibold">A busy Friday at {sim.facility}</h2>
              <p className="tnum mt-0.5 text-[13px] text-ink-2">{sim.slot}. Everything below ran through the real booking, waitlist, audit and pricing code.</p>
            </div>
            <div className="tnum grid grid-cols-3 gap-2 text-center">
              {[
                [sim.counts.attempts, 'tried to book'],
                [sim.counts.blocked, 'blocked overlaps'],
                [sim.counts.offers, 'waitlist offers'],
              ].map(([n, l]) => (
                <div key={String(l)} className="rounded-md border border-line bg-subtle p-2.5">
                  <span className="block text-2xl font-semibold">{n}</span>
                  <span className="text-[11px] text-ink-2">{l}</span>
                </div>
              ))}
            </div>
            <ol className="flex flex-col gap-2.5">
              {sim.steps.map((st, i) => (
                <li key={i} className="flex gap-2.5 text-[13px]">
                  <span className="tnum flex size-5 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-xs font-semibold text-primary">{i + 1}</span>
                  <span>
                    <strong className="font-semibold">{st.title}.</strong> <span className="text-ink-2">{st.detail}</span>
                  </span>
                </li>
              ))}
            </ol>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                onClick={() => {
                  setSim(null);
                  router.push('/admin/checkin');
                }}
              >
                See it in the audit log
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  setSim(null);
                  router.push('/admin');
                }}
              >
                See the dashboard
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
