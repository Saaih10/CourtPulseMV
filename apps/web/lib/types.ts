export type Sport = 'FUTSAL' | 'BADMINTON' | 'TURF_FOOTBALL';
export type Island = 'MALE' | 'HULHUMALE_1' | 'HULHUMALE_2';
export type Role = 'USER' | 'ADMIN' | 'SUPER_ADMIN';

export interface Me {
  id: string;
  email: string;
  name: string;
  role: Role;
  completedCount: number;
  noShowCount: number;
  facilityIds: string[];
  region?: string | null;
}

export interface Court {
  id: string;
  name: string;
  facilityId: string;
  facilityName: string;
  island: Island;
  sport: Sport;
  surface: string;
  indoor: boolean;
  baseRateMvr: number;
  lat: number;
  lng: number;
  distanceKm: number | null;
  openSlots: number;
}

export type SlotState = 'AVAILABLE' | 'BOOKED' | 'YOURS' | 'HELD' | 'HELD_BY_YOU' | 'LOCKED' | 'LOCKED_BY_YOU' | 'EXPIRED';

export interface Slot {
  start: string;
  end: string;
  label: string;
  durationMin: number;
  state: SlotState;
  priceMvr: number;
  waitlistCount: number;
  bookingId?: string;
  holdExpiresAt?: string;
}

export interface Recommendation {
  courtId: string;
  courtName: string;
  facilityName: string;
  available: boolean;
  alternativeStart: string | null;
  priceMvr: number;
  score: number;
  reasons: string[];
}

export interface Booking {
  id: string;
  ref: string;
  courtId: string;
  courtName: string;
  facilityId: string;
  facilityName: string;
  sport: Sport;
  start: string;
  end: string;
  status: 'HELD' | 'CONFIRMED' | 'CHECKED_IN' | 'CANCELLED' | 'NO_SHOW' | 'EXPIRED';
  source: string;
  priceMvr: number;
  holdExpiresAt: string | null;
  checkedInAt: string | null;
  createdAt: string;
}

export interface WaitlistEntry {
  id: string;
  courtId: string;
  courtName: string;
  facilityName: string;
  sport: Sport;
  start: string;
  end: string;
  status: 'WAITING' | 'OFFERED' | 'CLAIMED' | 'DECLINED' | 'EXPIRED' | 'CANCELLED' | 'FULFILLED_ELSEWHERE';
  flexMinutes: number;
  anyCourtInFacility: boolean;
  maxPriceMvr: number | null;
  priorityScore: number;
  priorityBreakdown: { wait: number; reliability: number; noShowPenalty: number; affinity: number };
  position: number | null;
  queueLength: number;
  joinedAt: string;
  offerExpiresAt: string | null;
  offeredBookingId: string | null;
  offeredStart: string | null;
}
