/* eslint-disable @typescript-eslint/no-explicit-any */
// ---------------------------------------------------------------- catalogue (same as the API seed)
export type Sport = 'FUTSAL' | 'BADMINTON' | 'TURF_FOOTBALL';
export interface Facility { id: string; name: string; island: string; address: string; lat: number; lng: number }
export interface Court { id: string; facilityId: string; name: string; sport: Sport; surface: string; indoor: boolean; rate: number; opens: number; closes: number; pop: number }

export const FAC: Facility[] = [
  { id: 'f-arena', name: 'Hulhumalé Futsal Arena', island: 'HULHUMALE_2', address: 'Nirolhu Magu, Hulhumalé Phase 2', lat: 4.2302, lng: 73.5441 },
  { id: 'f-youth', name: 'Youth Centre Courts', island: 'HULHUMALE_2', address: 'Hulhumalé Phase 2 Youth Centre', lat: 4.2331, lng: 73.5472 },
  { id: 'f-turf', name: 'Phase 2 Turf Ground', island: 'HULHUMALE_2', address: 'Hulhumalé Phase 2', lat: 4.2366, lng: 73.5418 },
  { id: 'f-central', name: 'Central Park Futsal', island: 'HULHUMALE_1', address: 'Central Park, Hulhumalé Phase 1', lat: 4.2121, lng: 73.5401 },
  { id: 'f-h1bad', name: 'Hulhumalé Badminton Centre', island: 'HULHUMALE_1', address: 'Hulhumalé Phase 1', lat: 4.2086, lng: 73.5386 },
  { id: 'f-maafannu', name: 'Maafannu Indoor Futsal', island: 'MALE', address: 'Maafannu, Malé', lat: 4.1746, lng: 73.5036 },
  { id: 'f-henveiru', name: 'Henveiru Sports Hall', island: 'MALE', address: 'Henveiru, Malé', lat: 4.1761, lng: 73.5149 },
];
export const C = (id: string, facilityId: string, name: string, sport: Sport, surface: string, indoor: boolean, rate: number, closes: number, pop: number): Court => ({
  id, facilityId, name, sport, surface, indoor, rate, opens: 420, closes, pop,
});
export const COURTS: Court[] = [
  C('c-arena-1', 'f-arena', 'Court 1', 'FUTSAL', 'indoor-synthetic', true, 450, 1440, 1),
  C('c-arena-2', 'f-arena', 'Court 2', 'FUTSAL', 'indoor-synthetic', true, 450, 1440, 1.08),
  C('c-arena-3', 'f-arena', 'Court 3', 'FUTSAL', 'indoor-synthetic', true, 450, 1440, 1),
  C('c-arena-4', 'f-arena', 'Court 4', 'FUTSAL', 'indoor-synthetic', true, 450, 1440, 0.95),
  C('c-youth-a', 'f-youth', 'Futsal Court A', 'FUTSAL', 'indoor-synthetic', true, 380, 1380, 0.9),
  C('c-youth-b1', 'f-youth', 'Badminton 1', 'BADMINTON', 'wooden', true, 200, 1380, 0.85),
  C('c-youth-b2', 'f-youth', 'Badminton 2', 'BADMINTON', 'wooden', true, 200, 1380, 0.8),
  C('c-turf-n', 'f-turf', 'Turf Pitch North', 'TURF_FOOTBALL', 'artificial-turf', false, 900, 1380, 0.95),
  C('c-turf-s', 'f-turf', 'Turf Pitch South', 'TURF_FOOTBALL', 'artificial-turf', false, 900, 1380, 0.85),
  C('c-central-1', 'f-central', 'Court 1', 'FUTSAL', 'outdoor-synthetic', false, 400, 1440, 0.9),
  C('c-central-2', 'f-central', 'Court 2', 'FUTSAL', 'outdoor-synthetic', false, 400, 1440, 0.88),
  ...[1, 2, 3, 4].map((n) => C(`c-h1bad-${n}`, 'f-h1bad', `Court ${n}`, 'BADMINTON', 'wooden', true, 220, 1380, 0.9)),
  C('c-maafannu-1', 'f-maafannu', 'Court 1', 'FUTSAL', 'indoor-synthetic', true, 500, 1440, 1.12),
  C('c-maafannu-2', 'f-maafannu', 'Court 2', 'FUTSAL', 'indoor-synthetic', true, 500, 1440, 1.1),
  ...[1, 2, 3].map((n) => C(`c-henveiru-${n}`, 'f-henveiru', `Badminton ${n}`, 'BADMINTON', 'wooden', true, 250, 1380, 1.05)),
];
export const courtById = new Map(COURTS.map((c) => [c.id, c]));
export const facById = new Map(FAC.map((f) => [f.id, f]));

// ---- regions: each region has its own facility admin who manages only that region's facilities.
export type RegionId = 'HULHUMALE' | 'MALE';
export const REGIONS: Record<RegionId, { label: string; islands: { id: string; label: string }[] }> = {
  HULHUMALE: { label: 'Hulhumalé', islands: [{ id: 'HULHUMALE_1', label: 'Hulhumalé Phase 1' }, { id: 'HULHUMALE_2', label: 'Hulhumalé Phase 2' }] },
  MALE: { label: 'Malé', islands: [{ id: 'MALE', label: 'Malé' }] },
};
export const regionOf = (island: string): RegionId => (island.startsWith('HULHUMALE') ? 'HULHUMALE' : 'MALE');
export const ISLAND_CENTER: Record<string, [number, number]> = { MALE: [4.1755, 73.509], HULHUMALE_1: [4.209, 73.539], HULHUMALE_2: [4.233, 73.545] };
export const SURFACES = ['indoor-synthetic', 'outdoor-synthetic', 'wooden', 'artificial-turf'];

const BASE_FAC = FAC.map((f) => ({ ...f }));
const BASE_COURTS = COURTS.map((c) => ({ ...c }));
/** Puts the facilities and courts back as they were at load (the demo's Reset button). */
export function resetCatalog() {
  FAC.length = 0;
  FAC.push(...BASE_FAC.map((f) => ({ ...f })));
  COURTS.length = 0;
  COURTS.push(...BASE_COURTS.map((c) => ({ ...c })));
  courtById.clear();
  for (const c of COURTS) courtById.set(c.id, c);
  facById.clear();
  for (const f of FAC) facById.set(f.id, f);
}
/** Replaces the facilities and courts with a saved copy (restoring the demo after a reload). */
export function setCatalog(fac: Facility[], courts: Court[]) {
  FAC.length = 0;
  FAC.push(...fac);
  COURTS.length = 0;
  COURTS.push(...courts);
  courtById.clear();
  for (const c of COURTS) courtById.set(c.id, c);
  facById.clear();
  for (const f of FAC) facById.set(f.id, f);
}
export const FRI_FROM = 690;
export const FRI_TO = 810;

export const FIRST = ['Ahmed', 'Mohamed', 'Ibrahim', 'Hassan', 'Ali', 'Ismail', 'Yoosuf', 'Abdulla', 'Moosa', 'Aishath', 'Fathimath', 'Mariyam', 'Hawwa', 'Shifa', 'Nuha', 'Zaha', 'Asim', 'Shaan', 'Rizwan'];
export const PLAYERS = Array.from({ length: 80 }, (_, i) => ({
  id: `p${i}`,
  name: `${FIRST[i % FIRST.length]} ${'ABDFHIJMNRSZ'[i % 12]}.`,
  completed: 4 + ((i * 7) % 30),
  noShows: i % 9 === 0 ? 3 : i % 5 === 0 ? 1 : 0,
}));

const BASE_PLAYERS = PLAYERS.map((p) => ({ ...p }));
/** Puts every sample player's show-up record back as it was at load (the demo's Reset button). */
export function resetPlayers() {
  PLAYERS.length = 0;
  PLAYERS.push(...BASE_PLAYERS.map((p) => ({ ...p })));
}

export function demand(sport: Sport, dow: number, hour: number) {
  const weekend = dow === 5 || dow === 6;
  let p: number;
  if (hour <= 8) p = sport === 'BADMINTON' ? 0.42 : 0.3;
  else if (hour <= 15) p = weekend ? 0.45 : 0.14;
  else if (hour === 16) p = weekend ? 0.7 : 0.38;
  else if (hour <= 18) p = weekend ? 0.82 : 0.68;
  else if (hour <= 21) p = weekend ? 0.93 : 0.88;
  else if (hour === 22) p = 0.7;
  else p = 0.45;
  if (sport === 'TURF_FOOTBALL' && hour >= 9 && hour <= 15 && !weekend) p *= 0.5;
  if (dow === 2 && hour === 20) p = Math.max(p, 0.97);
  return p;
}
