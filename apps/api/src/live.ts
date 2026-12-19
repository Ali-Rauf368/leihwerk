import type { ServerResponse } from "node:http";
import pg from "pg";
import { DATABASE_URL, type Db } from "./db.ts";

/** Live updates: NOTIFY is sent when the transaction commits, and reaches every API process. */
const clients = new Map<string, Set<ServerResponse>>();
export const publish = (db: Db, orgs: string[], msg: object) => db.query("select pg_notify('live',$1)", [JSON.stringify({ orgs, msg })]);

export function subscribe(org: string, res: ServerResponse): void {
  const set = clients.get(org) ?? new Set(); clients.set(org, set.add(res));
  res.on("close", () => { set.delete(res); if (!set.size && clients.get(org) === set) clients.delete(org); });
}
let stopped = false, current: pg.Client | undefined;
export async function listen(): Promise<void> {
  const c = new pg.Client({ connectionString: DATABASE_URL });
  let retried = false;
  const retry = () => { if (retried || stopped) return; retried = true; setTimeout(() => void listen(), 2000).unref(); };
  c.on("error", retry); c.on("end", retry);
  c.on("notification", (n) => {
    const { orgs, msg } = JSON.parse(n.payload!) as { orgs: string[]; msg: object };
    for (const o of new Set(orgs)) for (const res of clients.get(o) ?? []) res.write(`data: ${JSON.stringify(msg)}\n\n`);
  });
  try { await c.connect(); await c.query("listen live"); current = c; } catch { retry(); }
}
const beat = setInterval(() => { for (const s of clients.values()) for (const r of s) r.write(": ping\n\n"); }, 20_000); beat.unref();
export async function stopLive() { stopped = true; for (const s of clients.values()) for (const r of s) r.end(); await current?.end(); }
