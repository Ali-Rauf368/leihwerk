import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { addDays, berlinDay } from "@leihwerk/core";
import { buildApp } from "../src/app.ts";
import { migrate, one, pool } from "../src/db.ts";
import { fakeClaude, json, tool, type Reply } from "./fake-claude.ts";

if (!process.env.DATABASE_URL?.includes("test")) throw new Error("Refusing to run: DATABASE_URL must point to a test database");
let app: Awaited<ReturnType<typeof buildApp>>, claude: Awaited<ReturnType<typeof fakeClaude>>, answer: (b: any) => Reply | Promise<Reply>;
const today = berlinDay(new Date()), JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)]);
let n = 0;
async function company(name: string, admin = false) {
  const r = await app.inject({ method: "POST", url: "/api/signup", payload: { company: name, city: "Köln", name: "Test Person", email: `ai${++n}@test.example`, password: "long-enough-pw" } }), cookie = `lw_session=${r.cookies[0]!.value}`;
  const call = async (method: "GET" | "POST" | "DELETE", url: string, payload?: object | Buffer, type = "application/json") => { const x = await app.inject({ method, url: `/api${url}`, payload, headers: payload ? { cookie, "content-type": type } : { cookie } }); return { status: x.statusCode, body: x.headers["content-type"]?.toString().includes("json") ? x.json() : x.rawPayload }; };
  const org = (await call("GET", "/me")).body.org_id as string;
  if (admin) await pool.query("update users set is_admin=true where org_id=$1", [org]);
  return { call, org };
}
type Co = Awaited<ReturnType<typeof company>>;
const machine = async (o: Co, title = "Mini excavator") => (await o.call("POST", "/fleet", { title, category: "excavator", description: "", day_rate: 100_00, deposit: 500_00, instant: false, active: true })).body.id as string;
const ask = (c: Co, text = "I need a digger") => c.call("POST", "/ai/plan", { messages: [{ role: "user", text }] });
const toolOut = (b: any) => JSON.parse(b.messages.at(-1).content[0].content);
const used = async (c: Co) => (await c.call("GET", "/earnings")).body.aiUsed;

before(async () => {
  claude = await fakeClaude((b) => answer(b)); process.env.ANTHROPIC_BASE_URL = claude.url; process.env.ANTHROPIC_API_KEY = "test-key"; delete process.env.AI_DISABLED;
  await pool.query("drop schema public cascade; create schema public"); await migrate(); app = await buildApp({ limits: false });
});
beforeEach(() => { claude.requests.length = 0; });
after(async () => { await app.close(); await claude.close(); await pool.end(); });

test("planner: searches, then returns only real, free machines at our own price", async () => {
  const o = await company("Owner"), r = await company("Renter"), a = await machine(o), busy = await machine(o, "Busy excavator"), own = await machine(r, "Own excavator"), start = addDays(today, 5), end = addDays(today, 7);
  await r.call("POST", "/bookings", { assetId: busy, start, end, protection: false, card: "test_ok", requestKey: "busy-booking" });
  let found: any[] = [];
  answer = (b) => { if (b.messages.length === 1) return tool("search_machines", { category: "excavator", text: null, city: "Köln", max_km: null, start, end }); found = toolOut(b);
    const p = (machine_id: string, s = start) => ({ machine_id, start: s, end, reason: "Fits" });
    return json({ reply: "Take this one.", recommendations: [p(a), p(a), p(busy), p(own), p("not-a-uuid"), p("00000000-0000-4000-8000-000000000000")] }); };
  const x = await ask(r); assert.equal(x.status, 200, JSON.stringify(x.body));
  assert.deepEqual(found.map((f) => f.id).sort(), [a, own].sort()); assert.equal(found.find((f) => f.id === own).own_machine, true);
  assert.deepEqual(x.body.picks.map((p: any) => p.id), [a]); assert.equal(x.body.picks[0].total, 285_00 + 14_25 + 22_80);
  const c = (await one(pool, "select * from ai_calls where org_id=$1", [r.org]))!; assert.equal(c.status, "ok"); assert.equal(c.input, 2000); assert.equal(c.cost_microusd, 2000 * 4 + 400 * 20);
});
test("planner: tool errors go back to the model, endless loops stop", async () => {
  const r = await company("Renter"); let err: any;
  answer = (b) => { if (b.messages.length === 1) return tool("search_machines", { category: "excavator", text: null, city: "Köln", max_km: null, start: "2026-02-30", end: "x" }); err = b.messages.at(-1).content[0]; return json({ reply: "Which dates?", recommendations: [] }); };
  assert.equal((await ask(r)).body.reply, "Which dates?"); assert.equal(err.is_error, true);
  answer = () => tool("search_machines", { category: "excavator", text: null, city: "Köln", max_km: null, start: today, end: today }); claude.requests.length = 0;
  assert.equal((await ask(r)).status, 502); assert.equal(claude.requests.length, 8);
});
test("plan limit holds under parallel requests, and failures are not counted", async () => {
  const r = await company("Renter");
  answer = () => ({ status: 500, error: "down" }); assert.equal((await ask(r)).status, 502); assert.equal(await used(r), 0);
  await pool.query("insert into ai_calls(org_id,feature,status,metered) select $1,'planner','ok',true from generate_series(1,17)", [r.org]);
  answer = () => json({ reply: "Hi", recommendations: [] });
  const s = (await Promise.all(Array.from({ length: 8 }, () => ask(r)))).map((x) => x.status).sort();
  assert.deepEqual(s, [200, 200, 200, 429, 429, 429, 429, 429]); assert.equal(await used(r), 20);
});
test("the daily budget stops spending before Claude is called", async () => {
  const r = await company("Renter"); process.env.AI_DAILY_BUDGET_USD = "0";
  try { assert.equal((await ask(r)).status, 503); assert.equal(claude.requests.length, 0); } finally { delete process.env.AI_DAILY_BUDGET_USD; }
});
test("refusals, cut-off and malformed answers become clear errors", async () => {
  const r = await company("Renter");
  answer = () => ({ content: [], stop_reason: "refusal" }); assert.equal((await ask(r)).status, 422);
  answer = () => ({ content: [{ type: "text", text: '{"reply":' }], stop_reason: "max_tokens" }); assert.equal((await ask(r)).status, 502);
  answer = () => json({ nope: 1 }); assert.equal((await ask(r)).status, 502);
  answer = () => ({ status: 401, error: "bad key" }); assert.equal((await ask(r)).status, 503);
  assert.equal(await used(r), 0);
  assert.equal((await r.call("POST", "/ai/plan", { messages: [{ role: "assistant", text: "x" }] })).status, 400);
  process.env.AI_DISABLED = "1"; try { assert.equal((await ask(r)).status, 503); assert.equal((await r.call("GET", "/meta")).body.ai, false); } finally { delete process.env.AI_DISABLED; }
});
test("listing writer passes on the photo and rejects other files", async () => {
  const o = await company("Owner"); answer = () => json({ title: "Kubota KX018", category: "excavator", description: "Three buckets.", missing: ["How heavy is it?"] });
  const x = await o.call("POST", "/ai/listing", { notes: "kx018", image: JPEG.toString("base64") }); assert.equal(x.body.title, "Kubota KX018"); assert.equal(claude.requests[0].messages[0].content[0].source.media_type, "image/jpeg");
  assert.equal((await o.call("POST", "/ai/listing", { notes: "", image: Buffer.from("<svg/>").toString("base64") })).status, 415); assert.equal((await o.call("POST", "/ai/listing", { notes: " " })).status, 400);
});
test("condition photos are private, permanent evidence; the damage check is capped advice for neutral staff", async () => {
  const o = await company("Owner"), r = await company("Renter"), x = await company("Stranger"), staff = await company("Staff", true), a = await machine(o);
  const { id } = (await r.call("POST", "/bookings", { assetId: a, start: today, end: today, protection: false, card: "test_ok", requestKey: "evidence-1" })).body, go = (c: Co, b: object) => c.call("POST", `/bookings/${id}/actions`, b), up = (c: Co, s: string, b = JPEG) => c.call("POST", `/bookings/${id}/photos/${s}`, b, "image/jpeg");
  assert.equal((await up(o, "handover")).status, 409); await go(o, { do: "approve" });
  const p = await up(o, "handover"); assert.equal(p.status, 201); assert.equal((await up(x, "handover")).status, 404); assert.equal((await up(o, "handover", Buffer.from("<script>alert(1)</script>"))).status, 415);
  assert.equal((await x.call("GET", `/photos/${p.body.id}`)).status, 404); assert.equal((await r.call("GET", `/photos/${p.body.id}`)).status, 200); assert.equal((await o.call("DELETE", `/photos/${p.body.id}`)).status, 404);
  await go(o, { do: "pickup" }); await go(o, { do: "return" }); assert.equal((await up(o, "handover")).status, 409);
  await go(o, { do: "claim", amount: 200_00, reason: "Cracked side window" }); await go(r, { do: "contest_claim" });
  const assess = (c: Co) => c.call("POST", `/ai/assess/${id}`, {}); assert.equal((await assess(staff)).status, 409); assert.equal((await up(r, "return")).status, 201);
  answer = () => json({ verdict: "during_rental", confidence: "medium", summary: "Crack is new.", findings: [{ text: "Crack", photos: [2, 9] }, { text: "Invented", photos: [7] }], low_eur: 900, high_eur: 80, questions: [] });
  assert.equal((await assess(r)).status, 403); const s = await assess(staff); assert.equal(s.status, 200, JSON.stringify(s.body));
  assert.deepEqual([s.body.low, s.body.high], [80_00, 200_00]); assert.deepEqual(s.body.findings, [{ text: "Crack", photos: [2] }]);
  assert.equal(claude.requests.at(-1).messages[0].content.filter((c: any) => c.type === "image").length, 2);
  assert.equal((await staff.call("GET", `/bookings/${id}`)).body.assessment.result.verdict, "during_rental"); assert.equal((await r.call("GET", `/bookings/${id}`)).body.assessment, undefined);
  assert.equal((await one(pool, "select status from bookings where id=$1", [id]))!.status, "claimed", "the check never decides");
});
test("listing photos are public, limited and removable by the owner", async () => {
  const o = await company("Owner"), x = await company("Other"), a = await machine(o), up = (c: Co) => c.call("POST", `/fleet/${a}/photos`, JPEG, "image/jpeg");
  const r = await Promise.all(Array.from({ length: 7 }, () => up(o))); assert.equal(r.filter((y) => y.status === 201).length, 5); assert.equal((await up(x)).status, 404);
  const p = r.find((y) => y.status === 201)!.body.id; assert.equal((await app.inject(`/api/photos/${p}`)).statusCode, 200); assert.equal((await x.call("DELETE", `/photos/${p}`)).status, 404); assert.equal((await o.call("DELETE", `/photos/${p}`)).status, 200);
});
test("analyst is staff-only and every tool runs", async () => {
  const s = await company("Staff", true), r = await company("Renter"), outs: any[] = [];
  const calls = [["business_metrics", {}], ["rank_companies", { side: "owner", days: 365 }], ["supply_and_demand", { days: 90 }], ["rank_companies", { side: "owner; drop table orgs", days: 1 }]] as const;
  answer = (b) => { const i = (b.messages.length - 1) / 2; if (i) outs.push(b.messages.at(-1).content[0]); return i < calls.length ? tool(calls[i]![0], calls[i]![1]) : json({ reply: "Done" }); };
  const q = { messages: [{ role: "user", text: "How are we doing?" }] }; assert.equal((await r.call("POST", "/ai/analyst", q)).status, 403);
  assert.equal((await s.call("POST", "/ai/analyst", q)).body.reply, "Done"); assert.deepEqual(outs.map((x) => !!x.is_error), [false, false, false, true]); assert.ok(JSON.parse(outs[2].content).length > 0); assert.equal(await used(s), 0);
});
