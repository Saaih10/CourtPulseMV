/* eslint-disable @typescript-eslint/no-explicit-any */
import { sha256 } from './core';
import { ME, uid } from './state';

// ---------------------------------------------------------------- QR tokens (demo signing)
export const QR_SECRET = 'demo-only-secret';
export const b64 = (s: string) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64 = (s: string) => decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))));
export function signQr(bookingId: string) {
  const iat = Math.floor(Date.now() / 1000);
  const payload = { v: 1, bid: bookingId, uid: ME.id, jti: uid(), iat, exp: iat + 120 };
  const body = b64(JSON.stringify(payload));
  return { token: `cp1.${body}.${sha256(QR_SECRET + body).slice(0, 43)}`, payload };
}
