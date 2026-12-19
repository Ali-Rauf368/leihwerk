import { createHmac } from "node:crypto";
import { lookup as dnsLookup } from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import { pool, rows, type Db } from "./db.ts";
import { AppError } from "./errors.ts";

/** Customers choose these addresses, so they must never reach our own network. */
const blocked = new BlockList();
for (const [a, p] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3]] as const) blocked.addSubnet(a, p, "ipv4");
export function isPublic(ip: string): boolean {
  if (isIP(ip) === 4) return !blocked.check(ip, "ipv4");
  // Only global unicast, without the ranges that embed or tunnel IPv4 addresses.
  return isIP(ip) === 6 && /^[23]/i.test(ip) && !/^2002:|^2001:(0{1,4}:|:|db8:)/i.test(ip);
}
const local = () => process.env.ALLOW_LOCAL_WEBHOOKS === "1"; // tests only
export function checkUrl(raw: string): URL {
  let u: URL; try { u = new URL(raw); } catch { throw new AppError(400, "Please enter a full address, starting with https://"); }
  if (u.username || u.password) throw new AppError(400, "The address can't contain a user name or password");
  if (local()) return u;
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (u.protocol !== "https:" || (u.port && u.port !== "443")) throw new AppError(400, "The address must use https on the standard port");
  if (isIP(host) ? !isPublic(host) : !host.includes(".")) throw new AppError(400, "The address must be reachable on the public internet");
  return u;
}
/** Checks the very address the connection uses, so a DNS answer that changes in between can't get around it. */
const safeLookup = (host: string, opts: any, cb: any) => dnsLookup(host, { ...opts, all: true }, (e, list: any) => {
  if (e) return cb(e);
  if (!local() && list.some((a: any) => !isPublic(a.address))) return cb(new Error("address is not public"));
  return opts.all ? cb(null, list) : cb(null, list[0].address, list[0].family);
});
export const sign = (secret: string, t: number, body: string) => `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`;
function send(raw: string, secret: string, id: string, body: string): Promise<void> {
  return new Promise((ok, no) => {
    const u = checkUrl(raw), t = Math.floor(Date.now() / 1000);
    const req = (u.protocol === "https:" ? https : http).request(u, { method: "POST", lookup: safeLookup, agent: false, headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body), "user-agent": "Leihwerk-Webhooks/1", "leihwerk-delivery": id, "leihwerk-signature": sign(secret, t, body) } }, (res) => {
      res.resume(); const s = res.statusCode ?? 0; if (s >= 200 && s < 300) ok(); else no(new Error(`answered with status ${s}`)); // redirects count as failures
    });
    const timer = setTimeout(() => req.destroy(new Error("no answer within 10 seconds")), 10_000);
    req.on("close", () => clearTimeout(timer)); req.on("error", no); req.end(body);
  });
}
export const enqueue = (db: Db, orgs: string[], event: string, data: object) =>
  db.query("insert into deliveries(webhook_id,event,payload) select w.id,$2,$3 from webhooks w join orgs o on o.id=w.org_id and o.plan='fleet' where w.org_id=any($1::uuid[])", [orgs, event, data]);

const WAIT_MIN = [1, 5, 30, 120, 720];
export async function deliver(): Promise<number> {
  // Taking a delivery also postpones it: if this process dies, another one retries it.
  const due = await rows(pool, `update deliveries d set attempts=d.attempts+1, next_at=now()+interval '2 minutes' from webhooks w
    where w.id=d.webhook_id and d.id in (select id from deliveries where status='waiting' and next_at<=now() order by next_at limit 20 for update skip locked) returning d.*, w.url, w.secret`);
  await Promise.all(due.map(async (d) => {
    try {
      await send(d.url, d.secret, d.id, JSON.stringify({ id: d.id, type: d.event, created_at: d.at, data: d.payload }));
      await pool.query("update deliveries set status='delivered', error=null where id=$1", [d.id]);
    } catch (e: any) {
      const wait = WAIT_MIN[d.attempts - 1];
      await pool.query("update deliveries set status=$2, error=$3, next_at=now()+make_interval(mins=>$4) where id=$1", [d.id, wait ? "waiting" : "failed", String(e.message).slice(0, 200), wait ?? 0]);
    }
  }));
  return due.length;
}
