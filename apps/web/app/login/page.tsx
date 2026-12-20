
import { useState, type FormEvent } from 'react';
import { useSWRConfig } from 'swr';
import { useRouter } from '@/lib/navigation';
import { api, ApiError } from '@/lib/api';
import { REAL } from '@/lib/mode';
import { Icon, LogoMark } from '@/components/icons';
import { DEMO_ACCOUNTS } from '@/lib/demo';
import { ROLE_ICON, STEPS, acctLabel, useSignInAs } from '@/components/demo-guide';
import { T } from '@/lib/i18n';

const ROLE_BLURB = {
  USER: 'Find a court, book a slot, join waitlists and show a QR pass at the desk.',
  ADMIN: 'Run every facility in your region: occupancy, forecasts, pricing, check-in, and your courts and rates.',
  SUPER_ADMIN: 'Oversee both regions, add facilities anywhere, generate pricing and audit every change.',
} as const;

/** Sign in to an account you created, or create one. Accounts live in this browser only; passwords are stored salted and hashed. */
function AccountForm() {
  const router = useRouter();
  const { mutate } = useSWRConfig();
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await api(mode === 'up' ? '/api/auth/register' : '/api/auth/login', { method: 'POST', json: mode === 'up' ? { name, email, password } : { email, password } });
      await mutate(() => true, undefined, { revalidate: false });
      router.replace('/');
      void mutate(() => true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Try again.');
      setBusy(false);
    }
  };
  const field = 'h-11 w-full rounded-md border border-line-strong bg-card px-3 text-sm text-ink placeholder:text-ink-3';
  return (
    <form onSubmit={submit} className="flex w-full max-w-[440px] flex-col gap-3 rounded-2xl bg-card p-5 shadow-xl" aria-label={mode === 'up' ? 'Create account' : 'Sign in'}>
      <div role="tablist" aria-label="Account" className="grid grid-cols-2 gap-1 rounded-lg bg-canvas p-1">
        {(['in', 'up'] as const).map((m) => (
          <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => { setMode(m); setError(''); }} className={`h-9 rounded-md text-sm font-semibold ${mode === m ? 'bg-card text-ink shadow-sm' : 'text-ink-2 hover:text-ink'}`}>
            {m === 'in' ? 'Sign in' : 'Create account'}
          </button>
        ))}
      </div>
      {mode === 'up' && (
        <label className="flex flex-col gap-1 text-xs font-semibold text-ink-2">
          Full name
          <input className={field} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={60} required placeholder="Aisha Rasheed" />
        </label>
      )}
      <label className="flex flex-col gap-1 text-xs font-semibold text-ink-2">
        Email
        <input className={field} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" maxLength={80} required placeholder="you@example.com" />
      </label>
      <label className="flex flex-col gap-1 text-xs font-semibold text-ink-2">
        Password
        <input className={field} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'up' ? 'new-password' : 'current-password'} maxLength={100} required placeholder={mode === 'up' ? 'At least 8 characters, with a letter and a number' : ''} />
      </label>
      {error && <p role="alert" className="rounded-md border border-conflict-border bg-conflict-subtle px-3 py-2 text-[13px] text-conflict-text">{error}</p>}
      <button type="submit" disabled={busy} className="flex h-11 items-center justify-center rounded-md bg-primary text-sm font-semibold text-white hover:bg-primary-hover disabled:opacity-70">
        {busy ? 'Please wait…' : mode === 'up' ? 'Create account' : 'Sign in'}
      </button>
      <p className="text-xs text-ink-2">{REAL ? 'Accounts live in the database; passwords are stored as Argon2id hashes and sessions use an HttpOnly cookie. The sample roles below need no password in this local demo.' : 'Accounts and bookings are saved in this browser for the rest of the day, or until you press Reset. The sample roles below need no password.'}</p>
    </form>
  );
}

// Below the form, a one-click role picker: every one of these is a sample account.
function DemoLogin() {
  const signInAs = useSignInAs();
  const [busy, setBusy] = useState<string | null>(null);
  return (
    <main id="main" className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-nav p-4">
      <div aria-hidden="true" className="court-lines-wide pointer-events-none absolute inset-y-0 right-0 hidden w-[55%] opacity-90 lg:block" />
      <div className="relative w-full max-w-[1080px]">
        <div className="mb-6 flex items-center gap-2.5 text-white">
          <LogoMark />
          <span className="text-lg font-semibold">CourtPulse</span>
          <span className="rounded bg-primary px-1.5 text-[11px] font-semibold">MV</span>
          <span className="ml-2 rounded-full border border-white/20 px-2 py-0.5 text-xs text-[#94A3B8]">Demo</span>
        </div>
        <h1 className="text-[28px] leading-tight font-semibold text-white"><T>Choose who you want to be</T></h1>
        <p className="mt-1.5 max-w-xl text-[15px] text-[#94A3B8]">Court booking for futsal, badminton and turf football in Malé and Hulhumalé. Sign in or create an account, or try a sample role. Each role sees a different side of the app, with a short guided tour.</p>
        <div className="mt-6">
          <AccountForm />
        </div>
        <p className="mt-8 text-sm font-medium text-[#CBD5E1]">Or try a sample role. No password needed.</p>
        <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {DEMO_ACCOUNTS.map((a) => (
            <button
              key={a.email}
              disabled={!!busy}
              onClick={async () => {
                setBusy(a.email);
                await signInAs(a.email, a.role === 'USER' ? '/' : '/admin');
              }}
              className="group flex flex-col rounded-2xl bg-card p-5 text-left shadow-xl ring-primary transition hover:-translate-y-0.5 hover:ring-2 focus-visible:ring-2 disabled:opacity-70"
            >
              <span className="flex size-11 items-center justify-center rounded-xl bg-primary-subtle text-primary">
                <Icon name={ROLE_ICON[a.role]} size={22} />
              </span>
              <span className="mt-4 text-lg font-semibold">{acctLabel(a)}</span>
              <span className="text-[13px] text-ink-3">Signed in as {a.name}</span>
              <span className="mt-2 text-sm text-ink-2">{ROLE_BLURB[a.role]}</span>
              <ul className="mt-4 mb-5 flex flex-col gap-1.5 border-t border-line pt-3 text-[13px] text-ink-2">
                {STEPS[a.role].slice(0, 3).map((s) => (
                  <li key={s.id} className="flex items-center gap-2">
                    <Icon name="check" size={14} className="text-primary" />
                    {s.title}
                  </li>
                ))}
              </ul>
              <span className="mt-auto flex min-h-10 items-center justify-center rounded-md bg-primary px-3 pt-0 text-center text-sm font-semibold text-white group-hover:bg-primary-hover">
                {busy === a.email ? 'Signing in…' : `Enter as ${a.role === 'ADMIN' && a.region ? `admin · ${a.region}` : acctLabel(a).toLowerCase()}`}
              </span>
            </button>
          ))}
        </div>
        <p className="mt-6 text-[13px] text-[#94A3B8]">{REAL ? 'Sample data only, stored in your own local database. Press Reset in the demo bar to start over.' : 'Sample data only. Everything runs and is saved in this browser. Press Reset in the demo bar to start over.'}</p>
      </div>
    </main>
  );
}

export default function LoginPage() {
  return <DemoLogin />;
}
