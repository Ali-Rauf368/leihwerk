import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { addDays, berlinDay } from "@leihwerk/core";
import { buildApp } from "../src/app.ts";
import { changePlan, renewSubscriptions } from "../src/billing.ts";
import { sweep } from "../src/bookings.ts";
import { migrate, one, pool, rows, tx } from "../src/db.ts";
import { balance } from "../src/ledger.ts";

if (!process.env.DATABASE_URL?.includes("test")) throw new Error("Refusing to run: DATABASE_URL must point to a test database");
let app: Awaited<ReturnType<typeof buildApp>>;
const today = berlinDay(new Date()), later = (n: number) => new Date(Date.now() + n * 86_400_000);
let n = 0;
async function company(name: string) {
  const email = `${name}${++n}@test.example`;
  const r = await app.inject({ method: "POST", url: "/api/signup", payload: { company: name, city: "Köln", name: "Test Person", email, password: "long-enough-pw" } });
  assert.equal(r.statusCode, 200, r.body);
  const cookie = `lw_session=${r.cookies[0]!.value}`;
  const call = async (method: "GET" | "POST" | "PUT", url: string, payload?: object) => { const x = await app.inject({ method, url: `/api${url}`, payload, headers: { cookie } }); return { status: x.statusCode, body: x.json() }; };
  return { call, email, org: (await call("GET", "/me")).body.org_id as string };
}
type Co = Awaited<ReturnType<typeof company>>;
const machine = { title: "Mini excavator", category: "excavator", description: "", day_rate: 100_00, deposit: 500_00, instant: false, active: true };
const addMachine = async (o: Co, extra = {}) => { const r = await o.call("POST", "/fleet", { ...machine, ...extra }); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body.id as string; };
const book = (r: Co, assetId: string, from: number, to: number, extra = {}) => r.call("POST", "/bookings", { assetId, start: addDays(today, from), end: addDays(today, to), protection: false, card: "test_ok", requestKey: `key-${++n}-xxxx`, ...extra });
const go = (c: Co, id: string, body: object) => c.call("POST", `/bookings/${id}/actions`, body);
const ledgerOk = async () => assert.equal((await one(pool, "select coalesce(sum(amount),0)::bigint s from entries"))!.s, 0);
const account = async (a: string, booking: string) => (await one(pool, "select coalesce(sum(e.amount),0)::bigint s from entries e join journals j on j.id=e.journal_id where e.account=$1 and j.booking_id=$2", [a, booking]))!.s;

before(async () => { await pool.query("drop schema public cascade; create schema public"); await migrate(); app = await buildApp({ limits: false }); });
after(async () => { await app.close(); await pool.end(); });

test("twenty simultaneous requests for overlapping dates: exactly one wins", async () => {
  const owner = await company("Owner"), renters = await Promise.all(Array.from({ length: 5 }, () => company("Renter")));
  const a = await addMachine(owner);
  const res = await Promise.all(Array.from({ length: 20 }, (_, i) => book(renters[i % 5]!, a, 5 + (i % 3), 9 + (i % 3))));
  assert.equal(res.filter((r) => r.status === 201).length, 1); assert.equal(res.filter((r) => r.status === 409).length, 19);
  const winner = res.find((r) => r.status === 201)!.body.id;
  await go(owner, winner, { do: "decline" });
  assert.equal((await book(renters[0]!, a, 5, 9)).status, 201, "declined dates are free again");
});
test("sending the same request twice creates one booking", async () => {
  const o = await company("Owner"), r = await company("Renter"), a = await addMachine(o), k = { requestKey: "same-key-123" };
  const [x, y] = await Promise.all([book(r, a, 3, 4, k), book(r, a, 3, 4, k)]);
  assert.equal(x.status, 201, JSON.stringify(x.body)); assert.equal(y.status, 201, JSON.stringify(y.body)); assert.equal(x.body.id, y.body.id);
});
test("full rental: escrow, completion, commission and a single payout", async () => {
  const o = await company("Owner"), r = await company("Renter"), a = await addMachine(o);
  const { id } = (await book(r, a, 0, 1, { protection: true })).body;
  assert.equal((await go(r, id, { do: "approve" })).status, 403);
  assert.equal((await go(o, id, { do: "approve" })).status, 200);
  assert.equal(await account("escrow", id), -200_00); assert.equal(await balance(pool, o.org), 0);
  for (const d of ["pickup", "return", "complete"]) assert.equal((await go(o, id, { do: d })).status, 200, d);
  assert.equal((await go(o, id, { do: "complete" })).status, 409);
  assert.equal(await account("escrow", id), 0); assert.equal(await account("deferred_fees", id), 0);
  assert.equal(await account("revenue:commission", id), -30_00); assert.equal(await account("revenue:protection", id), -4_80);
  assert.equal(await balance(pool, o.org), 170_00 + 38_00 - 5_70); assert.equal(await account("vat_held", id), 0); assert.equal(await account("vat_payable", id), -(4_94 + 5_70));
  const p = await Promise.all([1, 2, 3].map(() => o.call("POST", "/payouts")));
  assert.deepEqual(p.map((x) => x.status).sort(), [200, 409, 409]); assert.equal(await balance(pool, o.org), 0);
  assert.equal((await r.call("POST", `/bookings/${id}/review`, { stars: 5, comment: "" })).status, 200);
  assert.equal((await r.call("POST", `/bookings/${id}/review`, { stars: 1, comment: "" })).status, 409);
  await ledgerOk();
});
test("a declined card leaves the request open and the ledger untouched", async () => {
  const o = await company("Owner"), r = await company("Renter"), a = await addMachine(o);
  const { id } = (await book(r, a, 3, 4, { card: "test_declined" })).body;
  assert.equal((await go(o, id, { do: "approve" })).status, 402);
  assert.equal((await r.call("GET", `/bookings/${id}`)).body.status, "requested"); assert.equal(await account("cash", id), 0);
});
test("late cancellation splits the rental; the owner cancelling refunds everything", async () => {
  const o = await company("Owner"), r = await company("Renter"), a = await addMachine(o);
  const one_ = (await book(r, a, 3, 4)).body.id; await go(o, one_, { do: "approve" }); await go(r, one_, { do: "cancel" });
  assert.equal(await account("owner_payable", one_), -(85_00 + 19_00 - 2_85)); assert.equal(await account("revenue:service_fee", one_), -10_00); assert.equal(await account("escrow", one_), 0);
  const two = (await book(r, a, 3, 4)).body.id; await go(o, two, { do: "approve" }); await go(o, two, { do: "cancel" });
  assert.equal(await account("owner_payable", two), 0); assert.equal(await account("deferred_fees", two), 0); assert.equal((await account("cash", two)) + (await account("expense:processing", two)), 0);
  await ledgerOk();
});
test("damage claims are capped by the deposit and only staff decide contested ones", async () => {
  const o = await company("Owner"), r = await company("Renter"), staff = await company("Staff"), a = await addMachine(o);
  const { id } = (await book(r, a, 0, 0)).body; for (const d of ["approve", "pickup", "return"]) await go(o, id, { do: d });
  assert.equal((await go(o, id, { do: "claim", amount: 500_01, reason: "Broken hydraulic arm" })).status, 400);
  assert.equal((await go(o, id, { do: "claim", amount: 300_00, reason: "Broken hydraulic arm" })).status, 200);
  assert.equal((await go(o, id, { do: "complete" })).status, 409); assert.equal((await go(r, id, { do: "contest_claim" })).status, 200);
  assert.equal((await go(o, id, { do: "resolve", amount: 300_00 })).status, 403);
  await pool.query("update users set is_admin=true where org_id=$1", [staff.org]);
  assert.equal((await go(staff, id, { do: "resolve", amount: 300_01 })).status, 400); assert.equal((await go(staff, id, { do: "resolve", amount: 120_00 })).status, 200);
  assert.equal(await balance(pool, o.org), 120_00 + 85_00 + 19_00 - 2_85); await ledgerOk();
});
test("companies cannot see or touch each other's data, and commission stays hidden from renters", async () => {
  const o = await company("Owner"), r = await company("Renter"), x = await company("Stranger"), a = await addMachine(o);
  const { id } = (await book(r, a, 3, 4)).body;
  assert.equal((await x.call("GET", `/bookings/${id}`)).status, 404); assert.equal((await go(x, id, { do: "cancel" })).status, 404);
  assert.equal((await x.call("PUT", `/fleet/${a}`, machine)).status, 404); assert.equal((await x.call("GET", "/admin/metrics")).status, 403);
  assert.equal((await r.call("GET", `/bookings/${id}`)).body.quote.commission, undefined); assert.equal((await o.call("GET", `/bookings/${id}`)).body.quote.commission, 30_00);
  assert.equal((await book(o, a, 6, 7)).status, 400); assert.equal((await app.inject("/api/bookings?side=renting")).statusCode, 401);
});
test("background jobs expire requests, close inspections and escalate silent claims", async () => {
  const o = await company("Owner"), r = await company("Renter"), a = await addMachine(o);
  const stale = (await book(r, a, 20, 21)).body.id, done = (await book(r, a, 0, 0)).body.id; for (const d of ["approve", "pickup", "return"]) await go(o, done, { do: d });
  const b = await addMachine(o), claim = (await book(r, b, 0, 0)).body.id; for (const d of ["approve", "pickup", "return"]) await go(o, claim, { do: d }); await go(o, claim, { do: "claim", amount: 10_00, reason: "Missing fuel cap" });
  const status = async (id: string) => (await one(pool, "select status,claim_status from bookings where id=$1", [id]))!;
  await sweep(); assert.equal((await status(stale)).status, "requested"); assert.equal((await status(done)).status, "returned");
  await Promise.all([sweep(later(6)), sweep(later(6))]);
  assert.equal((await status(stale)).status, "expired"); assert.equal((await status(done)).status, "completed"); assert.equal((await status(claim)).claim_status, "contested"); await ledgerOk();
});
test("plans: limits, immediate upgrade, downgrade at period end, no double billing", async () => {
  const o = await company("Owner"); const ids = []; for (let i = 0; i < 3; i++) ids.push(await addMachine(o));
  assert.equal((await o.call("POST", "/fleet", machine)).status, 403); assert.equal((await o.call("GET", "/price-hint?category=excavator")).status, 403);
  assert.equal((await o.call("POST", "/plan", { plan: "pro" })).status, 200); await addMachine(o);
  assert.equal((await o.call("GET", "/price-hint?category=excavator")).status, 200);
  const billed = async () => (await one(pool, "select count(*) n from journals where kind='subscription' and org_id=$1", [o.org]))!.n;
  await Promise.all([renewSubscriptions(later(30)), renewSubscriptions(later(30))]); assert.equal(await billed(), 2);
  await changePlan(o.org, "free"); assert.equal((await o.call("GET", "/me")).body.plan, "pro");
  await renewSubscriptions(later(60)); assert.equal(await billed(), 2);
  assert.deepEqual((await rows(pool, "select id from assets where org_id=$1 and active order by created_at", [o.org])).map((x) => x.id), ids);
});
test("the database rejects unbalanced or edited ledger entries", async () => {
  await assert.rejects(tx(async (db) => { const j = (await one(db, "insert into journals(key,kind,at) values('bad','x',now()) returning id"))!; await db.query("insert into entries(journal_id,account,amount) values($1,'cash',1)", [j.id]); }), /does not balance/);
  await assert.rejects(pool.query("update entries set amount=amount+1"), /append-only/);
});
test("search hides booked machines and handles odd input", async () => {
  const o = await company("Owner"), r = await company("Renter"), a = await addMachine(o, { title: "Unique 100% digger" });
  await book(r, a, 10, 12); const find = async (f: number, t: number) => (await app.inject(`/api/assets?q=${encodeURIComponent("100% dig")}&start=${addDays(today, f)}&end=${addDays(today, t)}`)).json().length;
  assert.equal(await find(12, 14), 0); assert.equal(await find(13, 14), 1);
  assert.equal((await app.inject("/api/assets?start=2026-02-30&end=2026-03-01")).statusCode, 400); assert.equal((await app.inject("/api/assets?city=constructor")).statusCode, 400);
});
