import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { hash, verify } from '@node-rs/argon2';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { q, q1 } from './db.js';
import { env } from './env.js';
import { HttpErr } from './format.js';
import { notify } from './notify.js';
import { ARGON } from './seed.js';
import { MIN } from './time.js';

export interface User {
  id: string; email: string; name: string; role: 'USER' | 'ADMIN' | 'SUPER_ADMIN'; region: 'HULHUMALE' | 'MALE' | null;
  can_login: boolean; active: boolean; completed: number; no_shows: number; password_hash: string | null; failed_logins: number; locked_until: Date | null;
}
declare module 'fastify' {
  interface FastifyRequest { account: User | null }
}

export const COOKIE = 'cp_session';
const MAX_FAILS = 5;
const SESSION_HOURS = 12;

/** Sessions are a signed JWT in an HttpOnly cookie, so page scripts can never read the token. */
export async function registerAuth(app: FastifyInstance) {
  await app.register(cookie);
  await app.register(jwt, { secret: env.jwtSecret });
  app.decorateRequest('account', null);
  // Load the account on every request: disabling an account takes effect immediately, not at token expiry.
  app.addHook('onRequest', async (req) => {
    const tok = req.cookies[COOKIE];
    if (!tok) return;
    try {
      const p = app.jwt.verify<{ sub: string }>(tok);
      req.account = (await q1<User>('SELECT * FROM users WHERE id = $1 AND active AND can_login', [p.sub])) ?? null;
    } catch {
      req.account = null;
    }
  });
}

export function startSession(app: FastifyInstance, reply: FastifyReply, userId: string) {
  const token = app.jwt.sign({ sub: userId }, { expiresIn: `${SESSION_HOURS}h` });
  reply.setCookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: env.cookieSecure, path: '/', maxAge: SESSION_HOURS * 3600 });
}
export const endSession = (reply: FastifyReply) => void reply.clearCookie(COOKIE, { path: '/' });

export const need = (req: FastifyRequest): User => {
  if (!req.account) throw new HttpErr(401, 'UNAUTHENTICATED', 'Sign in required');
  return req.account;
};
export const needAdmin = (req: FastifyRequest): User => {
  const u = need(req);
  if (u.role === 'USER') throw new HttpErr(403, 'FORBIDDEN', 'You do not have access to this resource');
  return u;
};

/** The facilities an admin manages: every facility on the islands of their region. A super admin (null) manages all. */
export async function facilityScope(u: User): Promise<string[] | null> {
  if (u.role === 'SUPER_ADMIN') return null;
  const islands = u.region === 'MALE' ? ['MALE'] : ['HULHUMALE_1', 'HULHUMALE_2'];
  return (await q<{ id: string }>('SELECT id FROM facilities WHERE island = ANY($1)', [islands])).map((r) => r.id);
}
export const inScope = (scope: string[] | null, facilityId: string) => !scope || scope.includes(facilityId);

export async function login(email: string, password: string | null): Promise<User> {
  // One message for "no such account", "wrong password" and "not allowed", so the form cannot be used to find accounts.
  const bad = () => new HttpErr(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
  const u = await q1<User>('SELECT * FROM users WHERE lower(email) = $1 AND can_login AND active', [email.trim().toLowerCase()]);
  if (!u) {
    await hash('x', ARGON).catch(() => {}); // spend the same time as a real check
    throw bad();
  }
  if (u.locked_until && u.locked_until.getTime() > Date.now()) throw new HttpErr(429, 'TOO_MANY_ATTEMPTS', 'Too many failed sign-ins. Try again in a few minutes.');
  const ok = u.password_hash
    ? password != null && (await verify(u.password_hash, password).catch(() => false))
    : env.demoOneClick && (password == null || password === env.samplePassword);
  if (!ok) {
    const fails = u.failed_logins + 1;
    await q('UPDATE users SET failed_logins = $2, locked_until = $3 WHERE id = $1', [u.id, fails >= MAX_FAILS ? 0 : fails, fails >= MAX_FAILS ? new Date(Date.now() + 5 * MIN).toISOString() : null]);
    throw bad();
  }
  await q('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = $1', [u.id]);
  return u;
}

export async function register(name: string, email: string, password: string): Promise<User> {
  name = name.trim().replace(/\s+/g, ' ');
  email = email.trim().toLowerCase();
  if (name.length < 2 || name.length > 60) throw new HttpErr(400, 'NAME_INVALID', 'Enter your name (2 to 60 characters)');
  if (email.length > 80 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new HttpErr(400, 'EMAIL_INVALID', 'Enter a valid email address');
  if (password.length < 8 || password.length > 100 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) throw new HttpErr(400, 'PASSWORD_WEAK', 'Use at least 8 characters with a letter and a number');
  const id = `u-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  try {
    await q("INSERT INTO users (id, email, name, role, password_hash) VALUES ($1,$2,$3,'USER',$4)", [id, email, name, await hash(password, ARGON)]);
  } catch (err: any) {
    if (err.code === '23505') throw new HttpErr(409, 'EMAIL_TAKEN', 'An account with this email already exists. Sign in instead.');
    throw err;
  }
  await notify(id, 'WELCOME', 'Welcome to CourtPulse', `Hi ${name}, your account is ready. Find a court, book a slot, and show your QR pass at the desk.`);
  return (await q1<User>('SELECT * FROM users WHERE id = $1', [id]))!;
}
