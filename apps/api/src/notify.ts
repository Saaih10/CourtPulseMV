import { Resend } from 'resend';
import { Db, pool, q, q1 } from './db.js';
import { env } from './env.js';
import { scheduleReminder } from './queue.js';
import { fmtWhen } from './format.js';

const resend = env.resendKey ? new Resend(env.resendKey) : null;
/** Sample addresses are not real mailboxes: those messages are recorded in the outbox but never handed to the mail provider. */
const isReal = (addr: string) => !/@(courtpulse\.mv|example\.(test|com)|players\.courtpulse\.mv)$/i.test(addr);

const nid = () => `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

interface Opts { sms?: boolean; sendAt?: number }

/**
 * Queues the messages for one event. Email always; SMS only when `sms` is true (the demo has no SMS gateway, so texts are
 * recorded as "logged"). Email goes through Resend when RESEND_API_KEY is set and the address is a real one; otherwise it is
 * recorded as "logged". A `sendAt` in the future makes it a scheduled message handled by the background worker.
 */
export async function notify(userId: string, kind: string, subject: string, body: string, o: Opts = {}, db: Db = pool) {
  const u = await q1<{ email: string; can_login: boolean }>('SELECT email, can_login FROM users WHERE id = $1', [userId], db);
  if (!u || !u.can_login) return; // the sample players are not mailboxes
  const future = o.sendAt && o.sendAt > Date.now();
  const rows: { id: string; channel: 'email' | 'sms'; to: string; body: string }[] = [{ id: nid(), channel: 'email', to: u.email, body }];
  if (o.sms) rows.push({ id: nid(), channel: 'sms', to: '+960 7•• ••••', body: body.length > 140 ? `${body.slice(0, 137)}…` : body });
  for (const r of rows) {
    await q(
      `INSERT INTO notifications (id, user_id, channel, kind, to_addr, subject, body, status, send_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [r.id, userId, r.channel, kind, r.to, subject, r.body, future ? 'scheduled' : 'logged', o.sendAt ? new Date(o.sendAt).toISOString() : null],
      db,
    );
    if (future) await scheduleReminder(r.id, o.sendAt!);
    else void deliver(r.id).catch(() => {});
  }
}

/** Sends one stored notification and records the outcome. Called straight away, or by the worker when a scheduled one is due. */
export async function deliver(id: string) {
  const n = await q1<{ channel: string; to_addr: string; subject: string; body: string; status: string }>('SELECT * FROM notifications WHERE id = $1', [id]);
  if (!n || n.status === 'sent') return;
  if (n.channel !== 'email' || !resend || !isReal(n.to_addr)) {
    await q("UPDATE notifications SET status = 'logged' WHERE id = $1", [id]);
    return;
  }
  try {
    const r = await resend.emails.send({ from: env.mailFrom, to: n.to_addr, subject: n.subject, text: n.body });
    await q("UPDATE notifications SET status = $2, provider_id = $3 WHERE id = $1", [id, r.error ? 'failed' : 'sent', r.data?.id ?? null]);
  } catch {
    await q("UPDATE notifications SET status = 'failed' WHERE id = $1", [id]);
  }
}

export { fmtWhen };
