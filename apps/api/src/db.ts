import { readFileSync } from "node:fs";
import pg from "pg";

pg.types.setTypeParser(1082, (v) => v);          // date stays "YYYY-MM-DD"
pg.types.setTypeParser(20, (v) => Number(v));    // bigint: cents stay far below 2^53
pg.types.setTypeParser(1700, (v) => Number(v));

export const DATABASE_URL = process.env.DATABASE_URL ?? "postgresql://leihwerk@127.0.0.1:55481/leihwerk";
export const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 12 });
pool.on("error", (e) => console.error("idle database connection failed:", e.message));
export type Db = pg.Pool | pg.PoolClient;

export async function rows<T = any>(db: Db, sql: string, params: unknown[] = []): Promise<T[]> { return (await db.query(sql, params)).rows as T[]; }
export async function one<T = any>(db: Db, sql: string, params: unknown[] = []): Promise<T | undefined> { return (await rows<T>(db, sql, params))[0]; }

export async function tx<T>(fn: (db: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    const out = await fn(c);
    await c.query("commit");
    return out;
  } catch (e) { await c.query("rollback").catch(() => {}); throw e; } finally { c.release(); }
}
export async function migrate(): Promise<void> {
  const sql = readFileSync(new URL("./schema.sql", import.meta.url), "utf8");
  await tx(async (db) => { await db.query("select pg_advisory_xact_lock(4810)"); await db.query(sql); });
}
