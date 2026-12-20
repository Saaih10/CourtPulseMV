import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { call, fresh, freeSlot, signIn } from './helpers';
import { COURTS, FAC } from '../catalog';
import { S, verifyAudit } from '../state';

beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: Date.parse('2026-12-20T08:00:00Z') }));
afterEach(() => vi.useRealTimers());

const newFacility = { name: 'Phase 1 Sports Hall', island: 'HULHUMALE_1', address: 'Hulhumalé Phase 1, Block C' };

describe('facilities and courts by region', () => {
  it('gives each region its own admin and each admin only that region', async () => {
    await fresh('admin');
    const own = (await call('GET', '/api/admin/catalog')).data;
    expect(own.regions.map((r: any) => r.id)).toEqual(['HULHUMALE']);
    expect(own.facilities.every((f: any) => f.region === 'HULHUMALE')).toBe(true);
    await call('POST', '/api/auth/login', { email: 'admin.male@courtpulse.mv' });
    const male = (await call('GET', '/api/admin/catalog')).data;
    expect(male.facilities.map((f: any) => f.id).sort()).toEqual(['f-henveiru', 'f-maafannu']);
    await signIn('super');
    const all = (await call('GET', '/api/admin/catalog')).data;
    expect(all.facilities).toHaveLength(7);
    expect(all.regions.map((r: any) => r.adminName)).toEqual(['Ibrahim Naseem', 'Hassan Waheed']);
  });

  it('adds a facility in the admin’s own region and refuses another region', async () => {
    await fresh('admin');
    const ok = await call('POST', '/api/admin/facilities', newFacility);
    expect(ok.status).toBe(201);
    expect(FAC.some((f) => f.id === ok.data.facility.id)).toBe(true);
    expect((await call('GET', '/api/admin/facilities')).data.facilities).toHaveLength(6);
    expect((await call('POST', '/api/admin/facilities', { ...newFacility, name: 'Henveiru Annex', island: 'MALE' })).data.error.code).toBe('WRONG_REGION');
    expect((await call('POST', '/api/admin/facilities', newFacility)).status).toBe(409);
    expect((await call('POST', '/api/admin/facilities', { ...newFacility, name: 'ab' })).data.error.code).toBe('NAME_INVALID');
    await call('POST', '/api/auth/login', { email: 'admin.male@courtpulse.mv' });
    expect((await call('GET', '/api/admin/facilities')).data.facilities.map((f: any) => f.id)).not.toContain(ok.data.facility.id);
  });

  it('lets a super admin add a facility in either region', async () => {
    await fresh('super');
    expect((await call('POST', '/api/admin/facilities', { name: 'Malé Annex', island: 'MALE', address: 'Malé, Henveiru' })).status).toBe(201);
    expect((await call('POST', '/api/admin/facilities', newFacility)).status).toBe(201);
  });

  it('adds a court that players can find and book, and rejects bad input', async () => {
    await fresh('admin');
    const bad = (b: object) => call('POST', '/api/admin/courts', { facilityId: 'f-arena', name: 'Court 5', sport: 'FUTSAL', surface: 'indoor-synthetic', indoor: true, baseRateMvr: 450, opens: 420, closes: 1380, ...b });
    expect((await bad({ baseRateMvr: 10 })).data.error.code).toBe('RATE_INVALID');
    expect((await bad({ baseRateMvr: 450.5 })).data.error.code).toBe('RATE_INVALID');
    expect((await bad({ opens: 450 })).data.error.code).toBe('HOURS_INVALID');
    expect((await bad({ opens: 720, closes: 840 })).data.error.code).toBe('HOURS_INVALID');
    expect((await bad({ sport: 'TENNIS' })).data.error.code).toBe('SPORT_INVALID');
    expect((await bad({ name: 'court 1' })).data.error.code).toBe('NAME_TAKEN');
    expect((await bad({ facilityId: 'f-maafannu' })).status).toBe(403);
    const made = await bad({ baseRateMvr: 480 });
    expect(made.status).toBe(201);
    const id = made.data.court.id;
    expect(COURTS.some((c) => c.id === id)).toBe(true);
    await signIn('player');
    expect((await call('GET', '/api/courts')).data.courts.some((c: any) => c.id === id && c.baseRateMvr === 480)).toBe(true);
    const { slot } = await freeSlot(id, 3);
    expect(slot).toBeTruthy();
    expect((await call('POST', '/api/bookings', { courtId: id, start: slot.start, durationMinutes: 60 })).status).toBe(201);
  });

  it('edits a court’s rate, keeps old booking prices, and locks the sport', async () => {
    await fresh('player');
    const { slot } = await freeSlot('c-arena-1', 3);
    const old = (await call('POST', '/api/bookings', { courtId: 'c-arena-1', start: slot.start, durationMinutes: 60 })).data.booking;
    await signIn('admin');
    expect((await call('PATCH', '/api/admin/courts/c-arena-1', { baseRateMvr: 520 })).status).toBe(200);
    expect(COURTS.find((c) => c.id === 'c-arena-1')!.rate).toBe(520);
    expect(S.bookings.find((b) => b.id === old.id)!.price).toBe(old.priceMvr);
    expect((await call('PATCH', '/api/admin/courts/c-arena-1', { sport: 'BADMINTON' })).data.error.code).toBe('SPORT_LOCKED');
    expect((await call('PATCH', '/api/admin/courts/c-maafannu-1', { baseRateMvr: 600 })).status).toBe(404);
    const ev = [...S.audit].reverse().find((a) => a.event === 'COURT_UPDATED')!;
    expect(ev.actorName).toBe('Ibrahim Naseem');
    expect(ev.payload.changes).toEqual({ base_rate_mvr: [450, 520] });
  });

  it('will not shorten opening hours past a booking that is already made', async () => {
    await fresh('player');
    const { slot } = await freeSlot('c-arena-2', 3);
    await call('POST', '/api/bookings', { courtId: 'c-arena-2', start: slot.start, durationMinutes: 60 });
    await signIn('admin');
    const r = await call('PATCH', '/api/admin/courts/c-arena-2', { opens: 360, closes: 720 });
    expect(r.status).toBe(409);
    expect(r.data.error.code).toBe('HOURS_CONFLICT');
  });

  it('records every change in the audit log and keeps the chains intact', async () => {
    await fresh('admin');
    const f = (await call('POST', '/api/admin/facilities', newFacility)).data.facility;
    await call('PATCH', `/api/admin/facilities/${f.id}`, { address: 'Hulhumalé Phase 1, Block D' });
    const c = (await call('POST', '/api/admin/courts', { facilityId: f.id, name: 'Hall 1', sport: 'BADMINTON', surface: 'wooden', indoor: true, baseRateMvr: 240, opens: 420, closes: 1380 })).data.court;
    await call('PATCH', `/api/admin/courts/${c.id}`, { baseRateMvr: 260 });
    const events = S.audit.map((a) => a.event);
    for (const e of ['FACILITY_CREATED', 'FACILITY_UPDATED', 'COURT_CREATED', 'COURT_UPDATED']) expect(events).toContain(e);
    expect(verifyAudit().intact).toBe(true);
    // The Malé admin must not see the Hulhumalé admin’s facility events.
    await call('POST', '/api/auth/login', { email: 'admin.male@courtpulse.mv' });
    const seen = (await call('GET', '/api/admin/audit?limit=200')).data.entries.map((e: any) => e.event);
    expect(seen).not.toContain('FACILITY_CREATED');
    expect(seen).not.toContain('COURT_CREATED');
  });

  it('Reset puts the sample facilities and courts back', async () => {
    await fresh('admin');
    await call('POST', '/api/admin/facilities', newFacility);
    await call('PATCH', '/api/admin/courts/c-arena-1', { baseRateMvr: 999 });
    await fresh('admin');
    expect(FAC).toHaveLength(7);
    expect(COURTS.find((c) => c.id === 'c-arena-1')!.rate).toBe(450);
  });

  it('keeps players out', async () => {
    await fresh('player');
    expect((await call('GET', '/api/admin/catalog')).status).toBe(403);
    expect((await call('POST', '/api/admin/facilities', newFacility)).status).toBe(403);
  });
});
