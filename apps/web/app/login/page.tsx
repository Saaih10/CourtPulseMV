
import { useState } from 'react';
import { Icon, LogoMark } from '@/components/icons';
import { DEMO_ACCOUNTS } from '@/lib/demo';
import { ROLE_ICON, STEPS, acctLabel, useSignInAs } from '@/components/demo-guide';
import { T } from '@/lib/i18n';

const ROLE_BLURB = {
  USER: 'Find a court, book a slot, join waitlists and show a QR pass at the desk.',
  ADMIN: 'Run every facility in your region: occupancy, forecasts, pricing, check-in, and your courts and rates.',
  SUPER_ADMIN: 'Oversee both regions, add facilities anywhere, generate pricing and audit every change.',
} as const;

// The sign-in screen is a one-click role picker: every account is a sample account.
function DemoLogin() {
  const signInAs = useSignInAs();
  const [busy, setBusy] = useState<string | null>(null);
  return (
    <main id="main" className="flex min-h-dvh items-center justify-center bg-nav p-4">
      <div className="w-full max-w-[1080px]">
        <div className="mb-6 flex items-center gap-2.5 text-white">
          <LogoMark />
          <span className="text-lg font-semibold">CourtPulse</span>
          <span className="rounded bg-primary px-1.5 text-[11px] font-semibold">MV</span>
          <span className="ml-2 rounded-full border border-white/20 px-2 py-0.5 text-xs text-[#94A3B8]">Demo</span>
        </div>
        <h1 className="text-[28px] leading-tight font-semibold text-white"><T>Choose who you want to be</T></h1>
        <p className="mt-1.5 max-w-xl text-[15px] text-[#94A3B8]">Court booking for futsal, badminton and turf football in Malé and Hulhumalé. Each role sees a different side of the app, with a short guided tour. You can switch role at any time.</p>
        <div className="mt-7 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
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
              <ul className="mt-4 flex flex-col gap-1.5 border-t border-line pt-3 text-[13px] text-ink-2">
                {STEPS[a.role].slice(0, 3).map((s) => (
                  <li key={s.id} className="flex items-center gap-2">
                    <Icon name="check" size={14} className="text-primary" />
                    {s.title}
                  </li>
                ))}
              </ul>
              <span className="mt-5 flex h-10 items-center justify-center rounded-md bg-primary text-sm font-semibold text-white group-hover:bg-primary-hover">
                {busy === a.email ? 'Signing in…' : `Enter as ${acctLabel(a).toLowerCase()}`}
              </span>
            </button>
          ))}
        </div>
        <p className="mt-6 text-[13px] text-[#94A3B8]">Sample data only. Everything runs in your browser and resets when you reload.</p>
      </div>
    </main>
  );
}

export default function LoginPage() {
  return <DemoLogin />;
}
