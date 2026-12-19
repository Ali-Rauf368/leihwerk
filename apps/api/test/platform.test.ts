import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { addDays, berlinDay, extendQuote, lateDays, quote, vatOf } from "@leihwerk/core";
import { buildApp } from "../src/app.ts";
import { act, type Actor } from "../src/bookings.ts";
import { migrate, one, pool, rows } from "../src/db.ts";
import { sendEmails } from "../src/mail.ts";
import { checkUrl, deliver, isPublic } from "../src/webhooks.ts";

if (!process.env.DATABASE_URL?.includes("test")) throw new Error("Refusing to run: DATABASE_URL must point to a test database");
let app: Awaited<ReturnType<typeof buildApp>>, n = 0;
const today = berlinDay(new Date()), later = (d: number) => new Date(Date.now() + d * 86_400_000);
const client = (headers: Record<string, string>) => async (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object) => { const x = await app.inject({ method, url: `/api${url}`, payload, headers }); return { status: x.statusCode, body: x.json(), cookie: x.cookies[0] && `lw_session=${x.cookies[0].value}` }; };
const anon = client({});
async function company(name: string) {
  const email = `p${++n}@test.example`, r = await anon("POST", "/signup", { company: name, city: "Köln", name: "Test Person", email, password: "long-enough-pw" }), call = client({ cookie: r.cookie! }), org = (await call("GET", "/me")).body.org_id as string;
  return { call, email, org, actor: { userId: null, orgId: org, name, admin: false, role: "manager" } as Actor };
}
type Co = Awaited<ReturnType<typeof company>>;
const machine = async (o: Co) => (await o.call("POST", "/fleet", { title: "Digger", category: "excavator", description: "", day_rate: 100_00, deposit: 500_00, instant: false, active: true })).body.id as string;
const book = async (r: Co, assetId: string, from: number, to: number, card = "test_ok") => (await r.call("POST", "/bookings", { assetId, start: addDays(today, from), end: addDays(today, to), protection: true, card, requestKey: `plat-key-${++n}` })).body.id as string;
const go = (c: Co, id: string, body: object) => c.call("POST", `/bookings/${id}/actions`, body);
const sums = async (id: string) => Object.fromEntries((await rows(pool, "select account,sum(amount)::bigint s from entries e join journals j on j.id=e.journal_id where booking_id=$1 group by 1", [id])).map((x) => [x.account, x.s]));
const token = async (to: string) => /#([\w-]+)/.exec((await one(pool, "select body from emails where recipient=$1 order by id desc limit 1", [to]))!.body)![1]!;

before(async () => { await pool.query("drop schema public cascade; create schema public"); await migrate(); app = await buildApp({ limits: false }); });
after(async () => { await app.close(); await pool.end(); });

test("pricing: longer is never cheaper, one late day is free", () => {
  const q = quote({ dayRate: 100_00, deposit: 0, start: "2026-03-01", end: "2026-03-13", protection: true, ownerPlan: "pro" }), x = extendQuote(q, "2026-03-01", "2026-03-14");
  assert.equal(x.rental, q.rental); assert.equal(x.gross - x.discount, x.rental); assert.ok(extendQuote(q, "2026-03-01", "2026-03-20").rental > q.rental);
  assert.deepEqual(["2026-03-12", "2026-03-13", "2026-03-14", "2026-03-15"].map((d) => lateDays("2026-03-13", d)), [0, 0, 0, 1]); assert.equal(vatOf(q).gross, q.total + vatOf(q).renter);
});
test("extension: conflict check, charge of the difference, invoices that match the ledger", async () => {
  const o = await company("Owner"), r = await company("Renter"), a = await machine(o), id = await book(r, a, 0, 1), next = await book(r, a, 6, 7);
  await go(o, id, { do: "approve" }); await go(o, id, { do: "pickup" });
  assert.equal((await go(r, id, { do: "extend", end: addDays(today, 6) })).status, 409); assert.equal((await go(o, id, { do: "extend", end: addDays(today, 3) })).status, 403);
  assert.equal((await go(r, id, { do: "extend", end: addDays(today, 3) })).status, 200); assert.equal((await go(r, id, { do: "approve_extension" })).status, 403);
  const x = (await o.call("GET", `/bookings/${id}`)).body.extension; assert.equal((await go(o, id, { do: "approve_extension" })).status, 200); assert.equal((await go(o, id, { do: "approve_extension" })).status, 409);
  const b = (await r.call("GET", `/bookings/${id}`)).body; assert.equal(b.end_day, addDays(today, 3)); assert.equal(b.quote.rental, 380_00); assert.equal(b.quote.payable, 380_00 + 19_00 + 30_40 + 72_20 + 9_39);
  assert.equal((await one(pool, "select sum(amount)::bigint s from entries e join journals j on j.id=e.journal_id where booking_id=$1 and account='escrow'", [id]))!.s, -380_00); assert.ok(x.cost > 0);
  await go(o, id, { do: "return" }); await go(o, id, { do: "complete" });
  const s = await sums(id); assert.deepEqual([s.escrow, s.deferred_fees, s.vat_held], [0, 0, 0]);
  const inv = await rows(pool, "select * from invoices where booking_id=$1", [id]), k = Object.fromEntries(inv.map((i) => [i.kind, i])); assert.equal(inv.length, 3);
  assert.equal(k.rental.gross + k.service.gross, b.quote.payable); assert.equal(-s.owner_payable, k.rental.gross - k.commission.gross); assert.equal(-s.vat_payable, k.service.vat + k.commission.vat);
  assert.equal((await r.call("GET", `/invoices/${k.commission.id}`)).status, 404); assert.equal((await r.call("GET", `/invoices/${k.rental.id}`)).status, 200); assert.deepEqual((await r.call("GET", `/bookings/${id}`)).body.invoices.length, 2);
  await assert.rejects(pool.query("update invoices set net=1"), /append-only/); assert.ok(next);
});
test("a machine booked meanwhile blocks the extension without charging", async () => {
  const o = await company("Owner"), r = await company("Renter"), a = await machine(o), id = await book(r, a, 0, 1); await go(o, id, { do: "approve" }); await go(r, id, { do: "extend", end: addDays(today, 4) });
  await book(await company("Other"), a, 3, 4); const before = await sums(id); assert.equal((await go(o, id, { do: "approve_extension" })).status, 409); assert.deepEqual(await sums(id), before); assert.equal((await r.call("GET", `/bookings/${id}`)).body.end_day, addDays(today, 1));
});
test("late returns are charged; a failed payment doesn't block the return", async () => {
  const o = await company("Owner"), r = await company("Renter");
  const run = async (card: string) => { const id = await book(r, await machine(o), 0, 0, card); await go(o, id, { do: "approve" }); await go(o, id, { do: "pickup" }); await act(id, { do: "return" }, o.actor, later(13)); return (await r.call("GET", `/bookings/${id}`)).body; };
  const ok = await run("test_ok"); assert.equal(ok.quote.lateDays, 12); assert.equal(ok.quote.late, 1500_00); assert.equal(ok.quote.rental, 1600_00);
  const bad = await run("test_limit"); assert.equal(bad.status, "returned"); assert.equal(bad.quote.late, undefined); assert.match(bad.events.at(-1).detail, /Payment failed/);
  await act(ok.id, { do: "complete" }, o.actor, later(14)); const s = await sums(ok.id); assert.deepEqual([s.escrow, s.deferred_fees, s.vat_held], [0, 0, 0]);
});
test("invoice numbers have no gaps when rentals close at the same time", async () => {
  const o = await company("Owner"), r = await company("Renter"), ids: string[] = [];
  for (let i = 0; i < 3; i++) { const id = await book(r, await machine(o), 0, 0); for (const d of ["approve", "pickup", "return"]) await go(o, id, { do: d }); ids.push(id); }
  await Promise.all(ids.map((id) => go(o, id, { do: "complete" })));
  for (const { series, n: max } of await rows(pool, "select * from invoice_counters")) assert.deepEqual((await rows(pool, "select right(number,5)::int x from invoices where number like $1 order by 1", [`${series}-%`])).map((x) => x.x), Array.from({ length: max }, (_, i) => i + 1));
});
test("roles: viewers read, dispatchers work, managers run the company", async () => {
  const o = await company("Owner"), a = await machine(o), join = async (role: string) => { const email = `${role}${++n}@test.example`; assert.equal((await o.call("POST", "/team/invites", { email, role })).status, 201); const t = await token(email), j = await anon("POST", "/join", { token: t, name: "New Person", password: "long-enough-pw" }); assert.equal(j.status, 200); assert.equal((await anon("POST", "/join", { token: t, name: "Again", password: "long-enough-pw" })).status, 410); return { call: client({ cookie: j.cookie! }), email }; };
  const v = await join("viewer"), d = await join("dispatcher"), m = { title: "Digger 2", category: "excavator", description: "", day_rate: 90_00, deposit: 0, instant: false, active: true };
  assert.equal((await v.call("GET", "/fleet")).body.length, 1); for (const [method, url, body] of [["PUT", `/fleet/${a}`, m], ["POST", "/fleet", m], ["POST", "/ai/plan", {}], ["POST", "/payouts", {}]] as const) assert.equal((await v.call(method, url, body)).status, 403, url);
  assert.equal((await d.call("PUT", `/fleet/${a}`, m)).status, 200); for (const [method, url] of [["POST", "/payouts"], ["POST", "/plan"], ["GET", "/team"], ["GET", "/integrations"], ["POST", "/team/invites"]] as const) assert.equal((await d.call(method, url, method === "POST" ? {} : undefined)).status, 403, url);
  const team = (await o.call("GET", "/team")).body.members, me = team.find((x: any) => x.me), vid = team.find((x: any) => x.email === v.email).id;
  assert.equal((await o.call("PUT", `/team/members/${me.id}`, { role: "viewer" })).status, 409); assert.equal((await (await company("Other")).call("DELETE", `/team/members/${vid}`)).status, 404);
  assert.equal((await o.call("DELETE", `/team/members/${vid}`)).status, 200); assert.equal((await v.call("GET", "/fleet")).status, 401); assert.equal((await anon("POST", "/login", { email: v.email, password: "long-enough-pw" })).status, 401);
});
test("password reset works once, ends other sessions and doesn't reveal accounts", async () => {
  const o = await company("Owner"); assert.deepEqual((await anon("POST", "/forgot", { email: "nobody@test.example" })).body, (await anon("POST", "/forgot", { email: o.email })).body);
  const t = await token(o.email); assert.equal((await anon("POST", "/join", { token: t, name: "Wrong kind", password: "long-enough-pw" })).status, 410);
  assert.equal((await anon("POST", "/reset", { token: t, password: "another-long-pw" })).status, 200); assert.equal((await anon("POST", "/reset", { token: t, password: "another-long-pw" })).status, 410);
  assert.equal((await o.call("GET", "/me")).status, 401); assert.equal((await anon("POST", "/login", { email: o.email, password: "another-long-pw" })).status, 200);
  const log = console.log; console.log = () => {}; try { await sendEmails(); } finally { console.log = log; } assert.equal((await one(pool, "select count(*) n from emails where sent_at is not null and body is not null"))!.n, 0);
});
test("API keys: Fleet only, limited rights, gone when deleted or downgraded", async () => {
  const o = await company("Owner"); await machine(o); assert.equal((await o.call("POST", "/integrations/keys", { name: "ERP", role: "viewer" })).status, 403); await o.call("POST", "/plan", { plan: "fleet" });
  const { key } = (await o.call("POST", "/integrations/keys", { name: "ERP", role: "viewer" })).body, k = client({ authorization: `Bearer ${key}` });
  assert.equal((await k("GET", "/fleet")).body.length, 1); assert.equal((await k("POST", "/fleet", {})).status, 403); assert.equal((await k("GET", "/team")).status, 403);
  await pool.query("update orgs set plan='pro' where id=$1", [o.org]); assert.equal((await k("GET", "/fleet")).status, 401); await pool.query("update orgs set plan='fleet' where id=$1", [o.org]);
  await o.call("DELETE", `/integrations/keys/${(await o.call("GET", "/integrations")).body.keys[0].id}`); assert.equal((await k("GET", "/fleet")).status, 401);
});
test("webhooks are signed, retried and cannot reach private networks", async () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "172.20.0.1", "192.168.1.1", "100.64.0.1", "0.0.0.0", "::1", "::", "fe80::1", "fd00::1", "::ffff:127.0.0.1", "64:ff9b::7f00:1", "2002:7f00:1::"]) assert.equal(isPublic(ip), false, ip);
  for (const ip of ["8.8.8.8", "2606:4700::1111"]) assert.equal(isPublic(ip), true, ip);
  for (const u of ["http://example.com", "https://127.0.0.1", "https://2130706433", "https://[::1]/", "https://localhost", "https://example.com:8443", "https://a:b@example.com", "ftp://example.com"]) assert.throws(() => checkUrl(u), u);
  const got: { sig: string; body: string }[] = []; let status = 500;
  const srv = createServer((q, s) => { let b = ""; q.on("data", (c) => (b += c)); q.on("end", () => { got.push({ sig: String(q.headers["leihwerk-signature"]), body: b }); s.writeHead(status).end(); }); }); await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  const o = await company("Owner"); await o.call("POST", "/plan", { plan: "fleet" }); process.env.ALLOW_LOCAL_WEBHOOKS = "1";
  try {
    const { secret } = (await o.call("POST", "/integrations/webhooks", { url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/x` })).body; await book(await company("Renter"), await machine(o), 3, 4);
    await deliver(); let d = (await o.call("GET", "/integrations")).body.recent[0]; assert.equal(d.status, "waiting"); assert.match(d.error, /500/); assert.equal(await deliver(), 0, "waits before retrying");
    status = 200; await pool.query("update deliveries set next_at=now()"); await Promise.all([deliver(), deliver()]); assert.equal(got.length, 2); d = (await o.call("GET", "/integrations")).body.recent[0]; assert.equal(d.status, "delivered");
    const { sig, body } = got[1]!, [, t, v] = /^t=(\d+),v1=(\w+)$/.exec(sig)!; assert.equal(v, createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")); assert.equal(JSON.parse(body).type, "booking.requested");
  } finally { delete process.env.ALLOW_LOCAL_WEBHOOKS; srv.close(); }
  // Saved earlier, but the name now points inside: refused when connecting.
  const x = await company("Rebind"); await pool.query("update orgs set plan='fleet' where id=$1", [x.org]); await pool.query("insert into webhooks(org_id,url,secret) values($1,'https://localhost.localdomain/','s')", [x.org]); await book(await company("Renter"), await machine(x), 3, 4); await deliver();
  assert.equal((await x.call("GET", "/integrations")).body.recent[0].status, "waiting");
});
