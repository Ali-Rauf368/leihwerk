import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { FastifyReply, FastifyRequest } from "fastify";
import { one, pool, type Db } from "./db.ts";
import { AppError } from "./errors.ts";
import type { Actor } from "./bookings.ts";

const derive = promisify(scrypt) as (p: string, s: Buffer, n: number) => Promise<Buffer>;
export async function hashPassword(p: string): Promise<string> { const s = randomBytes(16); return `${s.toString("hex")}:${(await derive(p, s, 32)).toString("hex")}`; }
const DUMMY = `${"0".repeat(32)}:${"0".repeat(64)}`;
export async function verifyPassword(p: string, stored = DUMMY): Promise<boolean> {
  const [s, h] = stored.split(":") as [string, string];
  return timingSafeEqual(await derive(p, Buffer.from(s, "hex"), 32), Buffer.from(h, "hex"));
}
const sha = (t: string) => createHash("sha256").update(t).digest("hex");
const COOKIE = "lw_session", DAYS = 14;
export async function startSession(db: Db, userId: string, reply: FastifyReply) {
  const token = randomBytes(32).toString("base64url");
  await db.query("delete from sessions where expires_at < now()");
  await db.query("insert into sessions values($1,$2, now() + make_interval(days => $3))", [sha(token), userId, DAYS]);
  reply.setCookie(COOKIE, token, { httpOnly: true, sameSite: "lax", path: "/", maxAge: DAYS * 86_400, secure: process.env.COOKIE_SECURE === "1" });
}
export async function endSession(req: FastifyRequest, reply: FastifyReply) {
  const t = req.cookies[COOKIE]; if (t) await pool.query("delete from sessions where token_hash=$1", [sha(t)]);
  reply.clearCookie(COOKIE, { path: "/" });
}
export async function currentUser(req: FastifyRequest): Promise<Actor | null> {
  const bearer = /^Bearer (lwk_[\w-]{20,})$/.exec(req.headers.authorization ?? "")?.[1];
  if (bearer) {
    const k = await one(pool, "update api_keys k set last_used_at=now() from orgs o where o.id=k.org_id and o.plan='fleet' and k.key_hash=$1 returning k.name,k.role,k.org_id,o.name org", [sha(bearer)]);
    return k ? { userId: null, orgId: k.org_id, name: `API key ${k.name}, ${k.org}`, admin: false, role: k.role } : null;
  }
  const t = req.cookies[COOKIE]; if (!t) return null;
  const u = await one(pool, "select u.id, u.org_id, u.name, u.is_admin, u.role, o.name org from sessions s join users u on u.id=s.user_id join orgs o on o.id=u.org_id where s.token_hash=$1 and s.expires_at > now() and u.active", [sha(t)]);
  return u ? { userId: u.id, orgId: u.org_id, name: `${u.name}, ${u.org}`, admin: u.is_admin, role: u.role } : null;
}
export async function requireUser(req: FastifyRequest): Promise<Actor> { const u = await currentUser(req); if (!u) throw new AppError(401, "Please sign in"); return u; }
export async function requireAdmin(req: FastifyRequest): Promise<Actor> { const u = await requireUser(req); if (!u.admin) throw new AppError(403, "Staff only"); return u; }

const OPEN = new Set(["/api/login", "/api/logout", "/api/signup", "/api/quote", "/api/join", "/api/forgot", "/api/reset"]);
const MANAGER = /^\/api\/(plan|payouts|team|integrations)(\/|$)/;
/** One gate for every route: a new route that changes something is closed to viewers unless it is listed as open. */
export async function checkRole(req: FastifyRequest): Promise<void> {
  const url = req.routeOptions.url ?? "", manager = MANAGER.test(url);
  if (!manager && (req.method === "GET" || req.method === "HEAD" || OPEN.has(url) || !url)) return;
  const u = await requireUser(req);
  if (manager && u.role !== "manager") throw new AppError(403, "Only managers of your company can do this");
  if (u.role === "viewer") throw new AppError(403, "Your account can view, but not change anything");
}
