/* eslint-disable @typescript-eslint/no-explicit-any */
// "How the queue moved" for one slot, rebuilt from the audit log. Other players are never named.
import { iso } from './core';
import { S } from './state';

export interface TimelineStep {
  at: string;
  kind: 'joined' | 'released' | 'offered' | 'declined' | 'expired' | 'claimed';
  mine: boolean;
  title: string;
  detail?: string;
}

export function slotTimeline(courtId: string, start: number, myId: string): TimelineStep[] {
  const startIso = iso(start);
  const out: TimelineStep[] = [];
  const mineEntry = (id: unknown) => S.entries.find((e) => e.id === id)?.userId === myId;
  for (const a of S.audit) {
    if (a.courtId !== courtId) continue;
    const b = a.bookingId ? S.bookings.find((x) => x.id === a.bookingId) : undefined;
    if (a.payload.slot_start !== startIso && b?.start !== start) continue;
    const at = iso(a.at);
    switch (a.event) {
      case 'WAITLIST_JOINED': {
        const mine = mineEntry(a.payload.entry_id);
        out.push({ at, kind: 'joined', mine, title: mine ? 'You joined the queue' : 'Another player joined the queue' });
        break;
      }
      case 'STATUS_CANCELLED': {
        const fromOffer = b?.source === 'WAITLIST';
        const mine = fromOffer && b?.userId === myId;
        out.push(
          fromOffer
            ? { at, kind: 'declined', mine, title: mine ? 'You declined the offer' : 'The offered player declined', detail: 'The slot moves to the next player in line.' }
            : { at, kind: 'released', mine: false, title: 'The current holder cancelled', detail: 'The slot is released and the waitlist is checked.' },
        );
        break;
      }
      case 'WAITLIST_OFFERED': {
        const mine = mineEntry(a.payload.entry_id);
        out.push({
          at, kind: 'offered', mine,
          title: mine ? 'The slot was offered to you' : 'The slot was offered to the top-ranked player',
          detail: `${a.payload.candidates} in line · priority ${Number(a.payload.score).toFixed(1)} · ${a.payload.hold_minutes}-minute hold`,
        });
        break;
      }
      case 'STATUS_EXPIRED': {
        const mine = b?.userId === myId;
        out.push({ at, kind: 'expired', mine, title: mine ? 'Your hold expired' : 'The hold expired with no answer', detail: 'The next player in line is offered the slot.' });
        break;
      }
      case 'STATUS_CONFIRMED': {
        const mine = b?.userId === myId;
        out.push({ at, kind: 'claimed', mine, title: mine ? 'You claimed the slot' : 'The offer was accepted' });
        break;
      }
    }
  }
  return out;
}
