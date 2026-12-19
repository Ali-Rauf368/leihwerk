import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import { berlinDay, cancellation, comparePlans, extendQuote, PLANS, quote, suggestRate, vatOf, type PlanId } from "@leihwerk/core";
import Fastify from "fastify";
import { z, ZodError } from "zod";
import { checkRole, endSession, hashPassword, requireAdmin, requireUser, startSession, verifyPassword } from "./auth.ts";
import { changePlan, requestPayout } from "./billing.ts";
import { act, createBooking } from "./bookings.ts";
import { registerAi } from "./ai/routes.ts";
import { aiEnabled, aiUsed } from "./ai/client.ts";
import { CATEGORIES, CITIES } from "./catalog.ts";
import { one, pool, rows, tx } from "./db.ts";
import { AppError, notFound } from "./errors.ts";
import { balance } from "./ledger.ts";
import { subscribe } from "./live.ts";
import { registerTeam } from "./team.ts";
import { businessMetrics } from "./metrics.ts";
import { CARDS } from "./payments.ts";
import { registerPhotos } from "./photos.ts";
import { BLOCKING, city, day, searchAssets, searchInput } from "./search.ts";

const cents = z.number().int().min(0).max(1_000_000_000);
const id = z.object({ id: z.string().uuid() });
const assetBody = z.object({ title: z.string().trim().min(3).max(120), category: z.enum(CATEGORIES), description: z.string().trim().max(2000), day_rate: cents.min(100).max(10_000_000), deposit: cents, instant: z.boolean(), active: z.boolean() });

export async function buildApp(opts: { logger?: boolean; limits?: boolean } = {}) {
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 64 * 1024 });
  app.removeContentTypeParser("text/plain"); // JSON only, which browsers never send across sites without a preflight
  await app.register(cookie);
  if (opts.limits !== false) await app.register(rateLimit, { global: false });
  app.addHook("preValidation", checkRole);
  app.setErrorHandler((e: any, req, reply) => {
    if (e instanceof ZodError) return reply.code(400).send({ error: e.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ") });
    const status = e instanceof AppError ? e.status : (e.statusCode ?? 500);
    if (status >= 500 && !(e instanceof AppError)) { req.log.error(e); return reply.code(500).send({ error: "Something went wrong on our side" }); }
    return reply.code(status).send({ error: e.message });
  });
  // Keyed by email, because behind the web proxy all visitors share one address.
  const guard = { config: { rateLimit: { max: 10, timeWindow: "1 minute", hook: "preHandler" as const, keyGenerator: (r: any) => String(r.body?.email ?? r.ip).toLowerCase() } } };

  app.get("/api/health", async () => { await pool.query("select 1"); return { ok: true }; });
  app.get("/api/meta", async () => ({ categories: CATEGORIES, cities: Object.keys(CITIES), plans: PLANS, today: berlinDay(new Date()), ai: aiEnabled() }));

  // --- accounts ---
  app.post("/api/signup", guard, async (req, reply) => {
    const b = z.object({ company: z.string().trim().min(2).max(120), city, name: z.string().trim().min(2).max(80), email: z.string().trim().toLowerCase().email(), password: z.string().min(10).max(200) }).parse(req.body);
    const hash = await hashPassword(b.password), [lat, lng] = CITIES[b.city]!;
    try {
      await tx(async (db) => {
        const o = (await one(db, "insert into orgs(name,city,lat,lng) values($1,$2,$3,$4) returning id", [b.company, b.city, lat, lng]))!;
        const u = (await one(db, "insert into users(org_id,email,name,password_hash) values($1,$2,$3,$4) returning id", [o.id, b.email, b.name, hash]))!;
        await startSession(db, u.id, reply);
      });
    } catch (e: any) { if (e.code === "23505") throw new AppError(409, "There is already an account with this email"); throw e; }
    return { ok: true };
  });
  app.post("/api/login", guard, async (req, reply) => {
    const b = z.object({ email: z.string().trim().toLowerCase(), password: z.string().max(200) }).parse(req.body);
    const u = await one(pool, "select id,password_hash from users where email=$1 and active", [b.email]);
    if (!(await verifyPassword(b.password, u?.password_hash)) || !u) throw new AppError(401, "Email or password is wrong");
    await startSession(pool, u.id, reply);
    return { ok: true };
  });
  app.post("/api/logout", async (req, reply) => { await endSession(req, reply); return { ok: true }; });
  app.get("/api/me", async (req) => {
    const u = await requireUser(req);
    if (!u.userId) throw new AppError(403, "API keys have no profile");
    return one(pool, `select u.name, u.email, u.is_admin, u.role, o.id org_id, o.name org, o.city, o.plan, o.next_plan, o.period_end,
      (select count(*) from bookings where owner_org=o.id and (status='requested' or extend_to is not null))+(select count(*) from bookings where renter_org=o.id and claim_status='open') todo
      from users u join orgs o on o.id=u.org_id where u.id=$1`, [u.userId]);
  });
  app.get("/api/live", async (req, reply) => {
    const u = await requireUser(req);
    reply.hijack();
    reply.raw.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" });
    reply.raw.write(": connected\n\n"); subscribe(u.orgId, reply.raw);
  });

  // --- marketplace (public) ---
  app.get("/api/assets", async (req) => {
    return searchAssets(searchInput.parse(req.query));
  });
  app.get("/api/assets/:id", async (req) => {
    const a = await one(pool, `select a.id,a.org_id,a.title,a.category,a.description,a.day_rate,a.deposit,a.active,(a.instant and o.plan<>'free') instant,o.name owner,o.city from assets a join orgs o on o.id=a.org_id where a.id=$1`, [id.parse(req.params).id]);
    if (!a) throw notFound("Machine");
    const [busy, reviews] = await Promise.all([
      rows(pool, `select start_day::date "from", end_day::date "to" from bookings where asset_id=$1 and status in ${BLOCKING} and end_day>=current_date-1 order by 1`, [a.id]),
      rows(pool, "select r.stars,r.comment,r.at,o.name from reviews r join bookings b on b.id=r.booking_id join orgs o on o.id=b.renter_org where r.asset_id=$1 order by r.at desc limit 10", [a.id]),
    ]);
    const photos = await rows(pool, "select id from photos where asset_id=$1 order by at", [a.id]);
    return { ...a, busy, reviews, photos: photos.map((p) => p.id) };
  });
  app.post("/api/quote", async (req) => {
    const b = z.object({ assetId: z.string().uuid(), start: day, end: day, protection: z.boolean() }).parse(req.body);
    const a = await one(pool, "select a.day_rate,a.deposit,o.plan from assets a join orgs o on o.id=a.org_id where a.id=$1 and a.active", [b.assetId]);
    if (!a) throw notFound("Machine");
    if (b.end < b.start) throw new AppError(400, "The end date must not be before the start date");
    // The owner's commission is between them and us, so renters don't get to see it.
    const full = quote({ dayRate: a.day_rate, deposit: a.deposit, start: b.start, end: b.end, protection: b.protection, ownerPlan: a.plan as PlanId }), { commission, commissionBp, ownerNet, ...q } = full, v = vatOf(full);
    return { ...q, vat: v.renter, payable: v.gross };
  });

  // --- bookings ---
  app.post("/api/bookings", async (req, reply) => {
    const u = await requireUser(req);
    const b = z.object({ assetId: z.string().uuid(), start: day, end: day, protection: z.boolean(), note: z.string().trim().max(1000).optional(), card: z.enum(CARDS), requestKey: z.string().min(8).max(80) }).parse(req.body);
    return reply.code(201).send(await createBooking(b, u));
  });
  app.get("/api/bookings", async (req) => {
    const u = await requireUser(req), { side } = z.object({ side: z.enum(["renting", "lending"]) }).parse(req.query);
    const [mine, other] = side === "renting" ? ["renter_org", "owner_org"] : ["owner_org", "renter_org"];
    return rows(pool, `select b.id,b.status,b.start_day,b.end_day,b.claim_status,b.created_at,a.title,a.category,o.name other,
      case when $2 then (b.quote->>'total')::bigint else (b.quote->>'ownerNet')::bigint end amount
      from bookings b join assets a on a.id=b.asset_id join orgs o on o.id=b.${other} where b.${mine}=$1
      order by case b.status when 'requested' then 0 when 'claimed' then 1 when 'returned' then 2 when 'active' then 3 when 'confirmed' then 4 else 5 end, b.start_day desc limit 200`, [u.orgId, side === "renting"]);
  });
  app.get("/api/bookings/:id", async (req) => {
    const u = await requireUser(req);
    const b = await one(pool, `select b.*,a.title,a.category,o.name owner,o.city,r.name renter, rv.stars, rv.comment from bookings b join assets a on a.id=b.asset_id join orgs o on o.id=b.owner_org join orgs r on r.id=b.renter_org left join reviews rv on rv.booking_id=b.id where b.id=$1`, [id.parse(req.params).id]);
    if (!b || (!u.admin && b.owner_org !== u.orgId && b.renter_org !== u.orgId)) throw notFound("Booking");
    const role = b.owner_org === u.orgId ? "owner" : b.renter_org === u.orgId ? "renter" : "staff";
    const events = await rows(pool, "select at,actor,kind,detail from booking_events where booking_id=$1 order by id", [b.id]);
    const photos = await rows(pool, "select p.id,p.stage,p.at,o.name as by from photos p join orgs o on o.id=p.org_id where p.booking_id=$1 order by p.at,p.id", [b.id]);
    const assessment = role === "staff" ? (await one(pool, "select result,photos,at from assessments where booking_id=$1", [b.id])) ?? null : undefined;
    const { card_ref, request_key, created_by, during, quote: full, ...rest } = b;
    const { commission, commissionBp, ownerNet, ...net } = full, v = vatOf(full), renterQuote = { ...net, vat: v.renter, payable: v.gross };
    const invoices = role === "staff" ? [] : await rows(pool, "select id,number,kind from invoices where booking_id=$1 and (recipient_org=$2 or issuer_org=$2) order by number", [b.id, u.orgId]);
    const ext = b.extend_to ? vatOf(extendQuote(full, b.start_day, b.extend_to)) : null;
    const today = berlinDay(new Date());
    return { ...rest, role, events, photos, assessment, today, invoices, extension: ext && { to: b.extend_to, cost: ext.gross - v.gross },
      quote: role === "renter" ? renterQuote : role === "owner" ? { ...full, vat: v.rental - v.commission, payable: full.ownerNet + v.rental - v.commission } : { ...full, vat: v.renter, payable: v.gross }, cancellation: b.status === "confirmed" && role !== "staff" ? (({ gross, reason }) => ({ total: gross, reason }))(cancellation(full, role as "owner" | "renter", today, b.start_day)) : null };
  });
  app.post("/api/bookings/:id/actions", async (req) => {
    const u = await requireUser(req);
    const a = z.discriminatedUnion("do", [
      ...(["approve", "decline", "pickup", "return", "complete", "cancel", "accept_claim", "contest_claim", "approve_extension", "decline_extension"] as const).map((d) => z.object({ do: z.literal(d) })),
      z.object({ do: z.literal("claim"), amount: cents.min(100), reason: z.string().trim().min(10).max(1000) }), z.object({ do: z.literal("resolve"), amount: cents }), z.object({ do: z.literal("extend"), end: day }),
    ] as any).parse(req.body) as any;
    return act(id.parse(req.params).id, a, u);
  });
  app.post("/api/bookings/:id/review", async (req) => {
    const u = await requireUser(req), b = z.object({ stars: z.number().int().min(1).max(5), comment: z.string().trim().max(1000) }).parse(req.body);
    const r = await pool.query("insert into reviews select id,asset_id,$3,$4,now() from bookings where id=$1 and renter_org=$2 and status='completed' on conflict do nothing", [id.parse(req.params).id, u.orgId, b.stars, b.comment]);
    if (!r.rowCount) throw new AppError(409, "You can review a finished rental once");
    return { ok: true };
  });

  // --- fleet ---
  app.get("/api/fleet", async (req) => {
    const u = await requireUser(req);
    return rows(pool, `select a.*, coalesce((select sum(upper(x.d)-lower(x.d)) from (select during*daterange(current_date-90,current_date) d from bookings where asset_id=a.id and status in ('confirmed','active','returned','claimed','completed')) x where not isempty(x.d)),0)::int booked_days,
      coalesce((select sum((quote->>'ownerNet')::bigint) from bookings where asset_id=a.id and status='completed'),0)::bigint earned from assets a where org_id=$1 order by a.active desc, a.created_at`, [u.orgId]);
  });
  const saveAsset = (orgId: string, body: unknown, assetId?: string) => tx(async (db) => {
    const b = assetBody.parse(body);
    const o = (await one(db, "select plan from orgs where id=$1 for update", [orgId]))!, plan = PLANS[o.plan as PlanId];
    if (b.active && plan.maxListings !== null) {
      const n = (await one(db, "select count(*) n from assets where org_id=$1 and active and id is distinct from $2", [orgId, assetId ?? null]))!.n;
      if (n >= plan.maxListings) throw new AppError(403, `${plan.name} includes ${plan.maxListings} active listings. Pause one or upgrade your plan.`);
    }
    const v = [orgId, b.title, b.category, b.description, b.day_rate, b.deposit, b.instant, b.active];
    const r = assetId
      ? await one(db, "update assets set title=$2,category=$3,description=$4,day_rate=$5,deposit=$6,instant=$7,active=$8 where org_id=$1 and id=$9 returning id", [...v, assetId])
      : await one(db, "insert into assets(org_id,title,category,description,day_rate,deposit,instant,active) values($1,$2,$3,$4,$5,$6,$7,$8) returning id", v);
    if (!r) throw notFound("Machine");
    return r;
  });
  app.post("/api/fleet", async (req, reply) => { const u = await requireUser(req); return reply.code(201).send(await saveAsset(u.orgId, req.body)); });
  app.put("/api/fleet/:id", async (req) => { const u = await requireUser(req); return saveAsset(u.orgId, req.body, id.parse(req.params).id); });
  app.get("/api/price-hint", async (req) => {
    const u = await requireUser(req), { category } = z.object({ category: z.enum(CATEGORIES) }).parse(req.query);
    const { plan } = (await one(pool, "select plan from orgs where id=$1", [u.orgId]))!;
    if (plan === "free") throw new AppError(403, "Price suggestions are part of Pro and Fleet");
    const others = await rows<{ day_rate: number }>(pool, "select day_rate from assets where active and category=$1 and org_id<>$2", [category, u.orgId]);
    const use = (await one(pool, `select coalesce(sum(upper(d)-lower(d)),0)::float8 days from (select b.during*daterange(current_date-60,current_date) d from bookings b join assets a on a.id=b.asset_id where a.category=$1 and a.active and b.status in ('confirmed','active','returned','claimed','completed')) x where not isempty(d)`, [category]))!;
    const n = (await one(pool, "select count(*) n from assets where active and category=$1", [category]))!.n, utilisation = n ? use.days / (n * 60) : 0;
    return { comparables: others.length, utilisation, suggestion: suggestRate(others.map((o) => o.day_rate), utilisation) };
  });

  // --- earnings and plan ---
  app.get("/api/earnings", async (req) => {
    const u = await requireUser(req);
    const [bal, pending, statement, vol, listings] = await Promise.all([
      balance(pool, u.orgId),
      one(pool, "select coalesce(sum((quote->>'ownerNet')::bigint),0)::bigint n from bookings where owner_org=$1 and status in ('confirmed','active','returned','claimed')", [u.orgId]),
      rows(pool, `select j.id, j.at, j.kind, j.booking_id, a.title, sum(-e.amount)::bigint amount from journals j join entries e on e.journal_id=j.id left join bookings b on b.id=j.booking_id left join assets a on a.id=b.asset_id
        where e.account='owner_payable' and e.org_id=$1 group by j.id, a.title order by j.at desc, j.id desc limit 60`, [u.orgId]),
      one(pool, "select coalesce(sum((quote->>'rental')::bigint),0)::bigint n from bookings where owner_org=$1 and status='completed' and closed_at > now()-interval '90 days'", [u.orgId]),
      one(pool, "select count(*) n from assets where org_id=$1 and active", [u.orgId]),
    ]);
    const monthly = Math.round(vol!.n / 3);
    return { balance: bal, pending: pending!.n, statement, monthlyRental: monthly, listings: listings!.n, advice: comparePlans(monthly, listings!.n), aiUsed: await aiUsed(pool, u.orgId) };
  });
  app.post("/api/payouts", async (req) => requestPayout((await requireUser(req)).orgId));
  app.post("/api/plan", async (req) => { const u = await requireUser(req); return changePlan(u.orgId, z.object({ plan: z.enum(["free", "pro", "fleet"]) }).parse(req.body).plan); });

  app.get("/api/admin/metrics", async (req) => { await requireAdmin(req); return businessMetrics(); });
  app.get("/api/invoices", async (req) => { const u = await requireUser(req); return rows(pool, "select i.id,i.number,i.kind,i.at,i.net,i.vat,i.gross,i.booking_id,i.recipient->>'name' recipient,i.issuer->>'name' issuer,coalesce(i.issuer_org=$1,false) sent from invoices i where recipient_org=$1 or issuer_org=$1 order by at desc, number desc limit 300", [u.orgId]); });
  app.get("/api/invoices/:id", async (req) => {
    const u = await requireUser(req), i = await one(pool, "select * from invoices where id=$1 and (recipient_org=$2 or issuer_org=$2 or $3)", [id.parse(req.params).id, u.orgId, u.admin]);
    if (!i) throw notFound("Invoice");
    return i;
  });
  registerTeam(app, guard);
  registerPhotos(app);
  registerAi(app);
  return app;
}
