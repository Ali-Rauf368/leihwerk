import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { hashPassword, requireUser, startSession } from "./auth.ts";
import { one, pool, rows, tx, type Db } from "./db.ts";
import { AppError, notFound } from "./errors.ts";
import { APP_URL, queueEmail } from "./mail.ts";
import { checkUrl } from "./webhooks.ts";

const sha = (t: string) => createHash("sha256").update(t).digest("hex"), secret = () => randomBytes(32).toString("base64url");
const id = z.object({ id: z.string().uuid() }), email = z.string().trim().toLowerCase().email().max(200), role = z.enum(["manager", "dispatcher", "viewer"]), password = z.string().min(10).max(200);
const needManager = async (db: Db, org: string) => { if (!(await one(db, "select 1 from users where org_id=$1 and active and role='manager'", [org]))) throw new AppError(409, "Your company needs at least one manager"); };
const needFleet = async (org: string) => { if ((await one(pool, "select plan from orgs where id=$1", [org]))!.plan !== "fleet") throw new AppError(403, "API access and webhooks are part of Fleet"); };
async function redeem(db: Db, token: string, kind: string) {
  const t = await one(db, "delete from auth_tokens where token_hash=$1 and kind=$2 returning *, expires_at > now() as valid", [sha(token), kind]);
  if (!t?.valid) throw new AppError(410, "This link has expired or was already used. Please ask for a new one.");
  return t;
}
export function registerTeam(app: FastifyInstance, guard: object) {
  app.get("/api/team", async (req) => {
    const u = await requireUser(req);
    const [company, members, invites] = await Promise.all([one(pool, "select name,city,address,vat_id,plan from orgs where id=$1", [u.orgId]),
      rows(pool, "select id,name,email,role,id=$2 as me from users where org_id=$1 and active order by created_at", [u.orgId, u.userId]),
      rows(pool, "select email,role,expires_at from auth_tokens where org_id=$1 and kind='invite' and expires_at>now() order by email", [u.orgId])]);
    return { company, members, invites };
  });
  app.put("/api/team/company", async (req) => {
    const u = await requireUser(req), b = z.object({ address: z.string().trim().max(300), vat_id: z.string().trim().toUpperCase().regex(/^([A-Z]{2}[0-9A-Z]{2,13})?$/, "Please check the VAT ID, for example DE123456789") }).parse(req.body);
    await pool.query("update orgs set address=$2,vat_id=$3 where id=$1", [u.orgId, b.address, b.vat_id]); return { ok: true };
  });
  app.post("/api/team/invites", async (req, reply) => {
    const u = await requireUser(req), b = z.object({ email, role }).parse(req.body), token = secret(), link = `${APP_URL}/join#${token}`;
    await tx(async (db) => {
      const org = (await one(db, "select name from orgs where id=$1 for update", [u.orgId]))!;
      if (await one(db, "select 1 from users where email=$1 and (active or org_id<>$2)", [b.email, u.orgId])) throw new AppError(409, "There is already an account with this email");
      if ((await one(db, "select count(*) n from auth_tokens where org_id=$1 and kind='invite' and expires_at>now() and email<>$2", [u.orgId, b.email]))!.n >= 20) throw new AppError(409, "You have 20 open invitations. Withdraw one first.");
      await db.query("delete from auth_tokens where org_id=$1 and kind='invite' and email=$2", [u.orgId, b.email]);
      await db.query("insert into auth_tokens values($1,'invite',$2,null,$3,$4,now()+interval '7 days')", [sha(token), u.orgId, b.email, b.role]);
      await queueEmail(db, b.email, `Join ${org.name} on Leihwerk`, `${u.name} invites you to work with them on Leihwerk.\n\nOpen this link within 7 days:\n${link}`);
    });
    return reply.code(201).send({ link });
  });
  app.delete("/api/team/invites/:email", async (req) => { const u = await requireUser(req); await pool.query("delete from auth_tokens where org_id=$1 and kind='invite' and email=$2", [u.orgId, z.object({ email }).parse(req.params).email]); return { ok: true }; });
  app.put("/api/team/members/:id", async (req) => {
    const u = await requireUser(req), b = z.object({ role }).parse(req.body), m = id.parse(req.params).id;
    await tx(async (db) => { await db.query("select 1 from orgs where id=$1 for update", [u.orgId]); const r = await db.query("update users set role=$3 where id=$1 and org_id=$2 and active", [m, u.orgId, b.role]); if (!r.rowCount) throw notFound("Person"); await needManager(db, u.orgId); });
    return { ok: true };
  });
  app.delete("/api/team/members/:id", async (req) => {
    const u = await requireUser(req), m = id.parse(req.params).id;
    await tx(async (db) => {
      await db.query("select 1 from orgs where id=$1 for update", [u.orgId]);
      const r = await db.query("update users set active=false where id=$1 and org_id=$2 and active", [m, u.orgId]); if (!r.rowCount) throw notFound("Person");
      await needManager(db, u.orgId); await db.query("delete from sessions where user_id=$1", [m]); await db.query("delete from auth_tokens where user_id=$1", [m]);
    });
    return { ok: true };
  });

  app.post("/api/join", guard, async (req, reply) => {
    const b = z.object({ token: z.string().max(100), name: z.string().trim().min(2).max(80), password }).parse(req.body), hash = await hashPassword(b.password);
    await tx(async (db) => {
      const t = await redeem(db, b.token, "invite");
      const u = await one(db, `insert into users(org_id,email,name,password_hash,role) values($1,$2,$3,$4,$5)
        on conflict (email) do update set name=excluded.name,password_hash=excluded.password_hash,role=excluded.role,active=true where users.org_id=excluded.org_id and not users.active returning id`, [t.org_id, t.email, b.name, hash, t.role]);
      if (!u) throw new AppError(409, "There is already an account with this email");
      await startSession(db, u.id, reply);
    });
    return { ok: true };
  });
  app.post("/api/forgot", guard, async (req) => {
    const b = z.object({ email }).parse(req.body), u = await one(pool, "select id,org_id from users where email=$1 and active", [b.email]);
    if (u) { const token = secret(); await tx(async (db) => {
      await db.query("delete from auth_tokens where user_id=$1 and kind='reset'", [u.id]);
      await db.query("insert into auth_tokens values($1,'reset',$2,$3,$4,null,now()+interval '1 hour')", [sha(token), u.org_id, u.id, b.email]);
      await queueEmail(db, b.email, "Set a new Leihwerk password", `Open this link within one hour to set a new password:\n${APP_URL}/reset#${token}\n\nIf you didn't ask for this, you can ignore this email.`);
    }); }
    return { ok: true }; // the same answer whether or not the account exists
  });
  app.post("/api/reset", guard, async (req, reply) => {
    const b = z.object({ token: z.string().max(100), password }).parse(req.body), hash = await hashPassword(b.password);
    await tx(async (db) => { const t = await redeem(db, b.token, "reset"); const r = await db.query("update users set password_hash=$2 where id=$1 and active", [t.user_id, hash]); if (!r.rowCount) throw notFound("Account"); await db.query("delete from sessions where user_id=$1", [t.user_id]); await startSession(db, t.user_id, reply); });
    return { ok: true };
  });

  // --- integrations ---
  app.get("/api/integrations", async (req) => {
    const u = await requireUser(req);
    const [keys, hooks, recent] = await Promise.all([rows(pool, "select id,name,hint,role,created_at,last_used_at from api_keys where org_id=$1 order by created_at", [u.orgId]), rows(pool, "select id,url,created_at from webhooks where org_id=$1 order by created_at", [u.orgId]),
      rows(pool, "select d.id,d.event,d.status,d.attempts,d.error,d.at,w.url from deliveries d join webhooks w on w.id=d.webhook_id where w.org_id=$1 order by d.at desc limit 20", [u.orgId])]);
    return { keys, hooks, recent };
  });
  app.post("/api/integrations/keys", async (req, reply) => {
    const u = await requireUser(req), b = z.object({ name: z.string().trim().min(1).max(60), role: z.enum(["dispatcher", "viewer"]) }).parse(req.body); await needFleet(u.orgId);
    const key = `lwk_${secret()}`;
    await tx(async (db) => { await db.query("select 1 from orgs where id=$1 for update", [u.orgId]); if ((await one(db, "select count(*) n from api_keys where org_id=$1", [u.orgId]))!.n >= 10) throw new AppError(409, "You can have 10 API keys"); await db.query("insert into api_keys(org_id,name,key_hash,hint,role) values($1,$2,$3,$4,$5)", [u.orgId, b.name, sha(key), key.slice(-4), b.role]); });
    return reply.code(201).send({ key });
  });
  app.delete("/api/integrations/keys/:id", async (req) => { const u = await requireUser(req), r = await pool.query("delete from api_keys where id=$1 and org_id=$2", [id.parse(req.params).id, u.orgId]); if (!r.rowCount) throw notFound("Key"); return { ok: true }; });
  app.post("/api/integrations/webhooks", async (req, reply) => {
    const u = await requireUser(req), b = z.object({ url: z.string().trim().max(500) }).parse(req.body); await needFleet(u.orgId);
    const url = checkUrl(b.url).href, s = `whsec_${secret()}`;
    await tx(async (db) => { await db.query("select 1 from orgs where id=$1 for update", [u.orgId]); if ((await one(db, "select count(*) n from webhooks where org_id=$1", [u.orgId]))!.n >= 5) throw new AppError(409, "You can have 5 webhooks"); await db.query("insert into webhooks(org_id,url,secret) values($1,$2,$3)", [u.orgId, url, s]); });
    return reply.code(201).send({ secret: s });
  });
  app.delete("/api/integrations/webhooks/:id", async (req) => { const u = await requireUser(req), r = await pool.query("delete from webhooks where id=$1 and org_id=$2", [id.parse(req.params).id, u.orgId]); if (!r.rowCount) throw notFound("Webhook"); return { ok: true }; });
}
