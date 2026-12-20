import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { env } from './env.js';
import { J } from './time.js';

/**
 * Check-in passes: `cp1.<payload>.<signature>`. The payload is base64url JSON, the signature is HMAC-SHA256 with a secret
 * that only the server knows, so a pass cannot be forged. Passes live 2 minutes and carry a unique id (jti) that can be
 * scanned once.
 */
const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url');
const sign = (body: string) => createHmac('sha256', env.qrSecret).update(body).digest('base64url');
export const PASS_SECONDS = 120;

export function signQr(bookingId: string, userId: string) {
  const iat = Math.floor(Date.now() / 1000);
  const payload = { v: 1, bid: bookingId, uid: userId, jti: randomUUID(), iat, exp: iat + PASS_SECONDS };
  const body = b64(JSON.stringify(payload));
  return { token: `cp1.${body}.${sign(body)}`, payload };
}

/** Returns the payload, or the reason it was rejected. Never throws on bad input. */
export function readQr(token: string): { ok: true; payload: J } | { ok: false; code: 'MALFORMED' | 'BAD_SIGNATURE' } {
  const parts = String(token ?? '').trim().split('.');
  if (parts.length !== 3 || parts[0] !== 'cp1') return { ok: false, code: 'MALFORMED' };
  const expected = Buffer.from(sign(parts[1]!));
  const given = Buffer.from(parts[2]!);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { ok: false, code: 'BAD_SIGNATURE' };
  try {
    return { ok: true, payload: JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8')) };
  } catch {
    return { ok: false, code: 'MALFORMED' };
  }
}
