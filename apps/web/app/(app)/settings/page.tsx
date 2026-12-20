
import { useEffect, useState } from 'react';
import useSWR from 'swr';
import { SHORTCUTS } from '@/components/shell';
import { Button, Card, Segmented } from '@/components/ui';
import { useToast } from '@/components/providers';
import { api, ApiError } from '@/lib/api';
import { Icon } from '@/components/icons';
import type { Me } from '@/lib/types';
import { T } from '@/lib/i18n';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
}

interface Prefs { sport: 'FUTSAL' | 'BADMINTON' | 'TURF_FOOTBALL' | null; window: 'any' | 'morning' | 'afternoon' | 'evening'; maxPrice: number | null }
interface Notice { id: string; at: string; channel: 'email' | 'sms'; kind: string; to: string; subject: string; body: string; status: 'sent' | 'scheduled' | 'logged' | 'failed'; sendAt: string | null }

const when = (iso: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Indian/Maldives' }).format(new Date(iso));

/** What you like to play. The Discover ranking uses it and says so in its reasons. */
function Preferences() {
  const { data, mutate } = useSWR<{ preferences: Prefs }>('/api/preferences');
  const toast = useToast();
  const [sport, setSport] = useState<Prefs['sport']>(null);
  const [win, setWin] = useState<Prefs['window']>('any');
  const [max, setMax] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!data) return;
    setSport(data.preferences.sport);
    setWin(data.preferences.window);
    setMax(data.preferences.maxPrice == null ? '' : String(data.preferences.maxPrice));
  }, [data]);
  const save = async () => {
    setErr('');
    try {
      await api('/api/preferences', { method: 'PUT', json: { sport, window: win, maxPrice: max === '' ? null : Number(max) } });
      await mutate();
      toast({ kind: 'success', title: 'Preferences saved', body: 'Discover now ranks courts that match them higher.' });
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Could not save your preferences');
    }
  };
  return (
    <Card className="flex flex-col gap-3 p-4">
      <h2 className="text-base font-semibold">Your preferences</h2>
      <p className="text-[13px] text-ink-2">Used to rank courts on Discover. Matching courts show “Your preferred sport” or “Within your budget”.</p>
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-semibold text-ink-2">Favourite sport</span>
        <Segmented label="Favourite sport" value={sport ?? 'none'} onChange={(v) => setSport(v === 'none' ? null : (v as Prefs['sport']))} options={[{ value: 'none', label: 'No pick' }, { value: 'FUTSAL', label: 'Futsal' }, { value: 'BADMINTON', label: 'Badminton' }, { value: 'TURF_FOOTBALL', label: 'Turf' }]} />
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-semibold text-ink-2">Usual time of day</span>
        <Segmented label="Usual time of day" value={win} onChange={setWin} options={[{ value: 'any', label: 'Any' }, { value: 'morning', label: 'Morning' }, { value: 'afternoon', label: 'Afternoon' }, { value: 'evening', label: 'Evening' }]} />
      </div>
      <label className="flex flex-col gap-1.5 text-xs font-semibold text-ink-2">
        Budget per hour (MVR, optional)
        <input inputMode="numeric" value={max} onChange={(e) => setMax(e.target.value.replace(/[^\d]/g, '').slice(0, 4))} placeholder="e.g. 450" className="tnum h-10 w-40 rounded-md border border-line-strong bg-card px-2.5 text-[13px] font-normal text-ink" />
      </label>
      {err && <p role="alert" className="text-[13px] text-conflict-text">{err}</p>}
      <div>
        <Button variant="primary" onClick={save}>Save preferences</Button>
      </div>
    </Card>
  );
}

/** The messages the system would send. The demo has no mail or SMS gateway, so nothing leaves the browser. */
function Outbox() {
  const { data } = useSWR<{ notifications: Notice[]; simulated?: boolean }>('/api/notifications', { refreshInterval: 4000 });
  const list = data?.notifications ?? [];
  return (
    <Card className="flex flex-col gap-3 p-4 lg:col-span-2">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="flex-1 text-base font-semibold">Notifications outbox</h2>
        <span className="rounded-full bg-hold-subtle px-2 py-0.5 text-xs font-medium text-hold-text">{data?.simulated === false ? 'Email through Resend' : 'Simulated: nothing is sent'}</span>
      </div>
      <p className="text-[13px] text-ink-2">Every booking, cancellation, waitlist offer and reminder queues an email, and a text for the urgent ones. Real email is sent through Resend when a key is configured; texts are always recorded only.</p>
      {list.length === 0 ? (
        <p className="rounded-md border border-dashed border-line-strong p-4 text-[13px] text-ink-2">Nothing yet. Book a court or join a waitlist and the messages appear here.</p>
      ) : (
        <ul className="flex max-h-[360px] flex-col divide-y divide-line overflow-y-auto rounded-md border border-line">
          {list.map((n) => (
            <li key={n.id} className="flex gap-3 p-3">
              <span className={`mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full ${n.channel === 'email' ? 'bg-info-subtle text-info' : 'bg-primary-subtle text-primary'}`}>
                <Icon name={n.channel === 'email' ? 'mail' : 'phone'} size={14} />
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <p className="text-[13px] font-semibold">
                  {n.subject} <span className="ml-1 text-xs font-medium text-ink-3">{n.channel === 'email' ? 'Email' : 'SMS'} to {n.to}</span>
                </p>
                <p className="text-[13px] text-ink-2">{n.body}</p>
                <p className="tnum text-xs text-ink-3">{n.status === 'scheduled' && n.sendAt ? `Scheduled for ${when(n.sendAt)}` : `${n.status === 'logged' ? 'Recorded' : n.status === 'failed' ? 'Failed' : 'Sent'} ${when(n.at)}`}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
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
      {u?.role === 'USER' && <Preferences />}
      <Outbox />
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
