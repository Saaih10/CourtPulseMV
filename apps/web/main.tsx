// Single-file preview entry: the real app's pages and shell, routed in memory.
// Storage can be refused inside the artifact frame, so fall back to memory.
try {
  const k = '__cp_probe';
  window.localStorage.setItem(k, '1');
  window.localStorage.removeItem(k);
} catch {
  const mem = new Map<string, string>();
  const store = {
    getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
    setItem: (k: string, v: string) => void mem.set(k, String(v)),
    removeItem: (k: string) => void mem.delete(k),
    clear: () => mem.clear(),
    key: (i: number) => [...mem.keys()][i] ?? null,
    get length() {
      return mem.size;
    },
  };
  try {
    Object.defineProperty(window, 'localStorage', { value: store, configurable: true });
  } catch {}
}

import { createRoot } from 'react-dom/client';
import './app/globals.css';
import { Providers } from '@/components/providers';
import { AppShell } from '@/components/shell';
import Discover from './app/(app)/page';
import Bookings from './app/(app)/bookings/page';
import Waitlists from './app/(app)/waitlists/page';
import Admin from './app/(app)/admin/page';
import Checkin from './app/(app)/admin/checkin/page';
import Settings from './app/(app)/settings/page';
import Login from './app/login/page';
import { useLoc } from '@/lib/router';
import { restoreDemo } from '@/lib/demo';
import { REAL } from '@/lib/mode';

const PAGES: Record<string, () => React.ReactElement> = {
  '/': () => <Discover />,
  '/bookings': () => <Bookings />,
  '/waitlists': () => <Waitlists />,
  '/admin': () => <Admin />,
  '/admin/checkin': () => <Checkin />,
  '/settings': () => <Settings />,
};

function App() {
  const { path } = useLoc();
  if (path === '/login') return <Login />;
  const Page = PAGES[path] ?? PAGES['/']!;
  return (
    <AppShell>
      <Page key={path} />
    </AppShell>
  );
}

async function boot() {
  if (!REAL) await restoreDemo(); // demo mode: pick up today's saved state before anything reads it
  createRoot(document.getElementById('root')!).render(
  <Providers>
    <a href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }} className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[100] focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-sm focus:font-semibold focus:text-white">Skip to content</a>
    <App />
  </Providers>,
  );
}
void boot();

// Installable PWA: register the offline shell where service workers are allowed (https or localhost, not a sandboxed preview).
if ('serviceWorker' in navigator && !import.meta.env.DEV) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
