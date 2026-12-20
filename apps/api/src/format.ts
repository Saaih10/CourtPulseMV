import { J } from './time.js';

const WHEN = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Indian/Maldives' });
export const fmtWhen = (t: number | Date) => WHEN.format(new Date(t));

export class HttpErr extends Error {
  constructor(public status: number, public code: string, msg: string, public details?: J) {
    super(msg);
  }
}
