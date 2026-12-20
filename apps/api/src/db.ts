import pg from 'pg';
import { env } from './env.js';

// Timestamps come back as JavaScript Dates; counts (int8) as numbers.
pg.types.setTypeParser(20, (v) => Number(v));
pg.types.setTypeParser(1700, (v) => Number(v));

export const pool = new pg.Pool({ connectionString: env.databaseUrl, max: 20 });
export type Db = pg.Pool | pg.PoolClient;

/** One statement. */
export async function q<T = any>(text: string, values: unknown[] = [], db: Db = pool): Promise<T[]> {
  return (await db.query(text, values as any[])).rows as T[];
}
export async function q1<T = any>(text: string, values: unknown[] = [], db: Db = pool): Promise<T | undefined> {
  return (await q<T>(text, values, db))[0];
}

/** Run `fn` in one transaction; rolls back if it throws. */
export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } catch (err) {
    await c.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    c.release();
  }
}

/** Postgres error code for "exclusion_violation": the overlap constraint refused the row. */
export const EXCLUSION_VIOLATION = '23P01';
export const UNIQUE_VIOLATION = '23505';
