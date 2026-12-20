// Facilities & courts: each regional admin manages the facilities in their region; a super admin manages every region.
import { useState } from 'react';
import useSWR, { useSWRConfig } from 'swr';
import { api, ApiError } from '@/lib/api';
import { fmtMvr } from '@/lib/format';
import { Icon } from './icons';
import { useToast } from './providers';
import { Button, Card, Empty, Modal, Skeleton } from './ui';
import { T } from '@/lib/i18n';

interface CatCourt { id: string; name: string; sport: 'FUTSAL' | 'BADMINTON' | 'TURF_FOOTBALL'; surface: string; indoor: boolean; baseRateMvr: number; opens: number; closes: number; upcoming: number }
interface CatFacility { id: string; name: string; island: string; address: string; region: string; adminName: string | null; courts: CatCourt[] }
interface Catalog { regions: { id: string; label: string; islands: { id: string; label: string }[]; adminName: string | null }[]; surfaces: string[]; facilities: CatFacility[] }

const SPORT = { FUTSAL: 'Futsal', BADMINTON: 'Badminton', TURF_FOOTBALL: 'Turf football' } as const;
const SURFACE: Record<string, string> = { 'indoor-synthetic': 'Indoor synthetic', 'outdoor-synthetic': 'Outdoor synthetic', wooden: 'Wooden floor', 'artificial-turf': 'Artificial turf' };
const hh = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:00`;
const HOURS_OPEN = [6, 7, 8, 9, 10, 11, 12];
const HOURS_CLOSE = [18, 19, 20, 21, 22, 23, 24];
const input = 'h-10 rounded-md border border-line-strong bg-card px-2.5 text-sm text-ink';

type FacilityForm = { id?: string; name: string; island: string; address: string };
type CourtForm = { id?: string; facilityId: string; name: string; sport: CatCourt['sport']; surface: string; indoor: boolean; rate: string; opens: number; closes: number };

export function FacilitiesCourts() {
  const toast = useToast();
  const { mutate } = useSWRConfig();
  const { data, error } = useSWR<Catalog>('/api/admin/catalog');
  const [fForm, setFForm] = useState<FacilityForm | null>(null);
  const [cForm, setCForm] = useState<CourtForm | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ field?: string; msg: string } | null>(null);

  if (error) return <Empty title="Couldn’t load facilities" body="Try again in a moment." />;
  if (!data) return <Skeleton className="h-64" />;
  const multi = data.regions.length > 1;

  const refresh = () => mutate(() => true);
  async function save(run: () => Promise<unknown>, done: string, close: () => void) {
    setBusy(true);
    setErr(null);
    try {
      await run();
      close();
      toast({ kind: 'success', title: done });
      await refresh();
    } catch (e) {
      const a = e as ApiError;
      setErr({ field: ({ NAME_INVALID: 'name', NAME_TAKEN: 'name', ADDRESS_INVALID: 'address', RATE_INVALID: 'rate', HOURS_INVALID: 'hours', HOURS_CONFLICT: 'hours' } as Record<string, string>)[a.code], msg: a.message });
    } finally {
      setBusy(false);
    }
  }

  const openFacility = (f?: CatFacility) => {
    setErr(null);
    setFForm(f ? { id: f.id, name: f.name, island: f.island, address: f.address } : { name: '', island: data.regions[0]!.islands[0]!.id, address: '' });
  };
  const openCourt = (facilityId: string, c?: CatCourt) => {
    setErr(null);
    setCForm(c ? { id: c.id, facilityId, name: c.name, sport: c.sport, surface: c.surface, indoor: c.indoor, rate: String(c.baseRateMvr), opens: c.opens, closes: c.closes } : { facilityId, name: '', sport: 'FUTSAL', surface: 'indoor-synthetic', indoor: true, rate: '', opens: 420, closes: 1380 });
  };
  const islands = data.regions.flatMap((r) => r.islands);

  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-wrap items-start gap-3 p-4">
        <div className="min-w-[240px] flex-1">
          <h2 className="text-base font-semibold"><T>Facilities & courts</T></h2>
          <p className="mt-0.5 text-[13px] text-ink-2">
            {multi ? 'As super admin you manage every region. Each region has its own facility admin.' : `You manage the facilities in ${data.regions[0]!.label}.`}
            {' '}
            <T>Changes show for players straight away and are written to the audit log under your name.</T>
          </p>
          {multi && (
            <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[13px]">
              {data.regions.map((r) => (
                <li key={r.id}><span className="text-ink-2">{r.label}:</span> <strong>{r.adminName}</strong></li>
              ))}
            </ul>
          )}
        </div>
        <Button variant="primary" onClick={() => openFacility()}><Icon name="plus" size={15} /> <T>Add facility</T></Button>
      </Card>

      {data.facilities.length === 0 && <Empty title="No facilities yet" body="Add the first facility in your region." />}

      {data.facilities.map((f) => (
        <Card key={f.id} className="overflow-hidden">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-4 py-3">
            <div className="min-w-[200px] flex-1">
              <h3 className="text-[15px] font-semibold">{f.name}</h3>
              <p className="text-[13px] text-ink-2">{islands.find((i) => i.id === f.island)?.label} · {f.address}{multi && f.adminName ? ` · Admin: ${f.adminName}` : ''}</p>
            </div>
            <Button size="sm" onClick={() => openFacility(f)} aria-label={`Edit ${f.name}`}><T>Edit facility</T></Button>
            <Button size="sm" onClick={() => openCourt(f.id)} aria-label={`Add a court to ${f.name}`}><Icon name="plus" size={14} /> <T>Add court</T></Button>
          </div>
          {f.courts.length === 0 ? (
            <p className="px-4 py-3 text-[13px] text-ink-2"><T>No courts yet. Add one so players can book it.</T></p>
          ) : (
            <table className="stack tnum w-full text-[13px]">
              <thead>
                <tr className="text-left text-[11px] text-ink-2">
                  <th scope="col" className="px-4 py-2 font-medium">Court</th>
                  <th scope="col" className="py-2 font-medium">Sport</th>
                  <th scope="col" className="py-2 font-medium">Surface</th>
                  <th scope="col" className="py-2 font-medium">Hours</th>
                  <th scope="col" className="py-2 text-right font-medium">Base rate</th>
                  <th scope="col" className="px-4 py-2"><span className="sr-only">Edit</span></th>
                </tr>
              </thead>
              <tbody>
                {f.courts.map((c) => (
                  <tr key={c.id} className="border-t border-line">
                    <td data-label="Court" className="px-4 py-2 font-medium">{c.name}</td>
                    <td data-label="Sport" className="py-2">{SPORT[c.sport]}</td>
                    <td data-label="Surface" className="py-2">{SURFACE[c.surface] ?? c.surface}{c.indoor ? ' · indoor' : ' · outdoor'}</td>
                    <td data-label="Hours" className="py-2">{hh(c.opens)}–{hh(c.closes)}</td>
                    <td data-label="Base rate" className="py-2 text-right font-medium">{fmtMvr(c.baseRateMvr)}<span className="font-normal text-ink-2"> /hr</span></td>
                    <td className="px-4 py-2 text-right"><Button size="sm" onClick={() => openCourt(f.id, c)} aria-label={`Edit ${c.name} at ${f.name}`}><T>Edit</T></Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      ))}

      <Modal open={!!fForm} onClose={() => setFForm(null)} label={fForm?.id ? 'Edit facility' : 'Add facility'} className="w-[min(460px,calc(100vw-24px))]">
        {fForm && (
          <form
            className="flex flex-col gap-3 p-5"
            onSubmit={(e) => {
              e.preventDefault();
              void save(
                () => (fForm.id ? api(`/api/admin/facilities/${fForm.id}`, { method: 'PATCH', json: fForm }) : api('/api/admin/facilities', { method: 'POST', json: fForm })),
                fForm.id ? 'Facility updated' : 'Facility added',
                () => setFForm(null),
              );
            }}
          >
            <h3 className="text-base font-semibold">{fForm.id ? 'Edit facility' : 'Add facility'}</h3>
            <label className="flex flex-col gap-1 text-xs font-medium text-ink-2">
              Facility name
              <input className={input} value={fForm.name} maxLength={60} onChange={(e) => setFForm({ ...fForm, name: e.target.value })} aria-invalid={err?.field === 'name'} />
              {err?.field === 'name' && <span role="alert" className="text-xs text-conflict-text">{err.msg}</span>}
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium text-ink-2">
              Island
              <select className={input} value={fForm.island} onChange={(e) => setFForm({ ...fForm, island: e.target.value })}>
                {data.regions.map((r) => (
                  <optgroup key={r.id} label={r.label}>
                    {r.islands.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
                  </optgroup>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium text-ink-2">
              Address
              <input className={input} value={fForm.address} maxLength={80} onChange={(e) => setFForm({ ...fForm, address: e.target.value })} aria-invalid={err?.field === 'address'} />
              {err?.field === 'address' && <span role="alert" className="text-xs text-conflict-text">{err.msg}</span>}
            </label>
            {err && !err.field && <p role="alert" className="rounded-md bg-conflict-subtle p-2.5 text-[13px] text-conflict-text">{err.msg}</p>}
            <div className="mt-1 flex justify-end gap-2">
              <Button type="button" onClick={() => setFForm(null)}>Cancel</Button>
              <Button type="submit" variant="primary" disabled={busy || fForm.name.trim().length < 3 || fForm.address.trim().length < 3}>{busy ? 'Saving…' : fForm.id ? 'Save changes' : 'Add facility'}</Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={!!cForm} onClose={() => setCForm(null)} label={cForm?.id ? 'Edit court' : 'Add court'} className="w-[min(480px,calc(100vw-24px))]">
        {cForm && (
          <form
            className="flex flex-col gap-3 p-5"
            onSubmit={(e) => {
              e.preventDefault();
              const json = { ...cForm, baseRateMvr: Number(cForm.rate) };
              void save(
                () => (cForm.id ? api(`/api/admin/courts/${cForm.id}`, { method: 'PATCH', json }) : api('/api/admin/courts', { method: 'POST', json })),
                cForm.id ? 'Court updated' : 'Court added',
                () => setCForm(null),
              );
            }}
          >
            <h3 className="text-base font-semibold">{cForm.id ? 'Edit court' : 'Add court'} <span className="font-normal text-ink-2">· {data.facilities.find((f) => f.id === cForm.facilityId)?.name}</span></h3>
            <div className="grid grid-cols-2 gap-3">
              <label className="col-span-2 flex flex-col gap-1 text-xs font-medium text-ink-2 sm:col-span-1">
                Court name
                <input className={input} value={cForm.name} maxLength={40} onChange={(e) => setCForm({ ...cForm, name: e.target.value })} aria-invalid={err?.field === 'name'} />
                {err?.field === 'name' && <span role="alert" className="text-xs text-conflict-text">{err.msg}</span>}
              </label>
              <label className="col-span-2 flex flex-col gap-1 text-xs font-medium text-ink-2 sm:col-span-1">
                Sport
                <select className={input} value={cForm.sport} disabled={!!cForm.id} onChange={(e) => setCForm({ ...cForm, sport: e.target.value as CatCourt['sport'] })}>
                  {Object.entries(SPORT).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </label>
              <label className="col-span-2 flex flex-col gap-1 text-xs font-medium text-ink-2 sm:col-span-1">
                Surface
                <select className={input} value={cForm.surface} onChange={(e) => setCForm({ ...cForm, surface: e.target.value })}>
                  {data.surfaces.map((s) => <option key={s} value={s}>{SURFACE[s] ?? s}</option>)}
                </select>
              </label>
              <label className="col-span-2 flex flex-col gap-1 text-xs font-medium text-ink-2 sm:col-span-1">
                Base rate (MVR per hour)
                <input className={input} inputMode="numeric" value={cForm.rate} onChange={(e) => setCForm({ ...cForm, rate: e.target.value.replace(/\D/g, '').slice(0, 4) })} aria-invalid={err?.field === 'rate'} />
                {err?.field === 'rate' && <span role="alert" className="text-xs text-conflict-text">{err.msg}</span>}
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-ink-2">
                Opens
                <select className={input} value={cForm.opens} onChange={(e) => setCForm({ ...cForm, opens: Number(e.target.value) })}>
                  {HOURS_OPEN.map((h) => <option key={h} value={h * 60}>{`${String(h).padStart(2, '0')}:00`}</option>)}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-ink-2">
                Closes
                <select className={input} value={cForm.closes} onChange={(e) => setCForm({ ...cForm, closes: Number(e.target.value) })}>
                  {HOURS_CLOSE.map((h) => <option key={h} value={h * 60}>{h === 24 ? '24:00 (midnight)' : `${h}:00`}</option>)}
                </select>
              </label>
              {err?.field === 'hours' && <p role="alert" className="col-span-2 text-xs text-conflict-text">{err.msg}</p>}
              <label className="col-span-2 flex items-center gap-2 text-[13px]">
                <input type="checkbox" className="size-4" checked={cForm.indoor} onChange={(e) => setCForm({ ...cForm, indoor: e.target.checked })} />
                Indoor court
              </label>
            </div>
            <p className="rounded-md bg-info-subtle p-2.5 text-xs text-info">
              Existing bookings keep the price they were booked at. Approved time-window prices from the Pricing tab still apply on top of the base rate. Slots follow your opening hours, and the Friday prayer closure (11:30–13:30) is blocked automatically.
            </p>
            {err && !err.field && <p role="alert" className="rounded-md bg-conflict-subtle p-2.5 text-[13px] text-conflict-text">{err.msg}</p>}
            <div className="mt-1 flex justify-end gap-2">
              <Button type="button" onClick={() => setCForm(null)}>Cancel</Button>
              <Button type="submit" variant="primary" disabled={busy || !cForm.name.trim() || !cForm.rate}>{busy ? 'Saving…' : cForm.id ? 'Save changes' : 'Add court'}</Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
