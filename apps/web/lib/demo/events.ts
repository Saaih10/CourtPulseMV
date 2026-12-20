/* eslint-disable @typescript-eslint/no-explicit-any */
import { J, iso } from './core';
import { S } from './state';

// ---------------------------------------------------------------- live events (stands in for SSE)
export const listeners = new Set<DemoEventSource>();
export function emit(event: string, data: J) {
  for (const l of listeners) l.push(event, data);
}
export const availability = (courtId: string, start: number, end: number, change: string) =>
  emit('availability', { courtId, start: iso(start), end: iso(end), change, at: iso(Date.now()) });

export class DemoEventSource extends EventTarget {
  readyState = 0;
  onerror: ((e: Event) => void) | null = null;
  onopen: ((e: Event) => void) | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  url: string;
  withCredentials = false;
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 2;
  constructor(url: string) {
    super();
    this.url = url;
    listeners.add(this);
    setTimeout(() => {
      this.readyState = 1;
      this.push('hello', { connectedAt: iso(Date.now()), courts: 'all', user: !!S.session });
    }, 120);
  }
  push(event: string, data: J) {
    if (this.readyState === 2) return;
    this.dispatchEvent(new MessageEvent(event, { data: JSON.stringify(data) }));
  }
  close() {
    this.readyState = 2;
    listeners.delete(this);
  }
}
