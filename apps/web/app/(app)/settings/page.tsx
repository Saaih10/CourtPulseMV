
import { useEffect, useState } from 'react';
import useSWR from 'swr';
import { SHORTCUTS } from '@/components/shell';
import { Button, Card } from '@/components/ui';
import type { Me } from '@/lib/types';
import { T } from '@/lib/i18n';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
}

export default function SettingsPage() {
  const { data } = useSWR<{ user: Me }>('/api/auth/me');
  const [install, setInstall] = useState<BeforeInstallPromptEvent | null>(null);
  useEffect(() => {
    const h = (e: Event) => {
      e.preventDefault();
      setInstall(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', h);
    return () => window.removeEventListener('beforeinstallprompt', h);
  }, []);
  const u = data?.user;
  return (
    <div className="grid max-w-5xl gap-4 lg:grid-cols-2">
      <h1 className="text-[22px] leading-7 font-semibold tracking-tight lg:col-span-2"><T>Settings</T></h1>
      <Card className="flex flex-col gap-3 p-4">
        <h2 className="text-base font-semibold"><T>Profile</T></h2>
        {u && (
          <dl className="tnum grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13px]">
            <dt className="text-ink-2">Name</dt>
            <dd>{u.name}</dd>
            <dt className="text-ink-2">Email</dt>
            <dd>{u.email}</dd>
            <dt className="text-ink-2">Role</dt>
            <dd>{u.role.replace('_', ' ').toLowerCase()}</dd>
            <dt className="text-ink-2">Sessions played</dt>
            <dd>{u.completedCount}</dd>
            <dt className="text-ink-2">No-shows</dt>
            <dd>{u.noShowCount}</dd>
          </dl>
        )}
        <p className="text-xs text-ink-2">Your show-up record affects your waitlist priority.</p>
      </Card>
      <Card className="flex flex-col gap-3 p-4">
        <h2 className="text-base font-semibold">Install the app</h2>
        <p className="text-[13px] text-ink-2">Install CourtPulse as a desktop or home-screen app. It opens in its own window and keeps its menu-bar shortcuts.</p>
        <Button variant="primary" disabled={!install} onClick={() => install?.prompt()}>
          {install ? 'Install CourtPulse' : 'Use your browser menu → Install app'}
        </Button>
      </Card>
      <Card className="flex flex-col gap-3 p-4 lg:col-span-2">
        <h2 className="text-base font-semibold">Keyboard shortcuts</h2>
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          {SHORTCUTS.map(([k, v]) => (
            <div key={k} className="flex items-center gap-3">
              <dt>
                <kbd className="rounded border border-line-strong bg-subtle px-1.5 py-0.5 font-mono text-xs">{k}</kbd>
              </dt>
              <dd className="text-ink-2">{v}</dd>
            </div>
          ))}
        </dl>
      </Card>
    </div>
  );
}
