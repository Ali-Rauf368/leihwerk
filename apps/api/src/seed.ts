import { addDays, berlinDay, type PlanId } from "@leihwerk/core";
import { hashPassword } from "./auth.ts";
import { changePlan, renewSubscriptions } from "./billing.ts";
import { act, createBooking, sweep, type Actor } from "./bookings.ts";
import { CITIES } from "./catalog.ts";
import { migrate, one, pool, tx } from "./db.ts";
import { AppError } from "./errors.ts";
import { payout } from "./ledger.ts";

/** Plays 26 weeks of fictional history through the real booking engine, so every demo number is backed by the ledger. */
await migrate();
if (await one(pool, "select 1 from orgs limit 1")) { console.log("Database already has data, not seeding."); await pool.end(); process.exit(0); }

let s = 20260; const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
const pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)]!;
const hash = await hashPassword("leihwerk-demo");
const now = new Date(), WEEKS = 26, start = new Date(+now - WEEKS * 7 * 86_400_000);

const orgs: { id: string; name: string; plan: PlanId; actor: Actor; joined: number }[] = [];
async function org(name: string, city: string, plan: PlanId, person: string, email: string, joinedDay = 0, admin = false) {
  const [lat, lng] = CITIES[city]!, at = new Date(+start + joinedDay * 86_400_000);
  const o = (await one(pool, "insert into orgs(name,city,lat,lng,created_at,address,vat_id) values($1,$2,$3,$4,$5,$6,'DE000000000') returning id", [name, city, lat, lng, at, `Musterstraße ${orgs.length + 1}, ${city}`]))!;
  const u = (await one(pool, "insert into users(org_id,email,name,password_hash,is_admin,created_at) values($1,$2,$3,$4,$5,$6) returning id", [o.id, email, person, hash, admin, at]))!;
  const row = { id: o.id, name, plan, joined: joinedDay, actor: { userId: u.id, orgId: o.id, name: `${person}, ${name}`, admin, role: "manager" as const } };
  orgs.push(row); return row;
}
await org("Leihwerk", "Köln", "free", "Robin Staff", "admin@leihwerk.example", 0, true);
const owner = await org("Rheinbau Maschinen", "Köln", "pro", "Mara Owner", "owner@leihwerk.example");
const renter = await org("Dachwerk Brandt", "Bonn", "free", "Jonas Renter", "renter@leihwerk.example");
const more: [string, string, PlanId][] = [["Westpark Mietpark", "Düsseldorf", "fleet"], ["Kranich Hebetechnik", "Dortmund", "fleet"], ["Eifel Tiefbau", "Aachen", "pro"], ["Mainblick Bau", "Frankfurt", "pro"], ["Isar Gerüstbau", "München", "pro"], ["Alsterbau", "Hamburg", "pro"], ["Spreewerk", "Berlin", "pro"], ["Galabau Linden", "Köln", "free"], ["Neckar Beton", "Stuttgart", "free"], ["Pleiße Hochbau", "Leipzig", "free"], ["Leine Straßenbau", "Hannover", "free"], ["Siebengebirge Garten", "Bonn", "free"], ["Ruhr Fassaden", "Dortmund", "free"], ["Domblick Sanierung", "Köln", "free"], ["Hafen Metallbau", "Düsseldorf", "free"], ["Taunus Dach", "Frankfurt", "free"]];
for (const [i, [n, c, p]] of more.entries()) await org(n, c, p, "Alex Demo", `demo${i + 1}@leihwerk.example`, Math.floor(rnd() * 70));

const MODELS: [string, string, number, number, string][] = [
  ["Mini excavator 1.8 t", "excavator", 145_00, 1500_00, "Rubber tracks, three buckets included. Fits through a 1 m gate."], ["Midi excavator 5.5 t", "excavator", 235_00, 2500_00, "Closed cab, hydraulic quick coupler and tilting bucket."],
  ["Scissor lift 10 m, electric", "lift", 98_00, 1000_00, "For indoor use on level floors. Non-marking tyres."], ["Articulated boom lift 16 m", "lift", 189_00, 2000_00, "Diesel, all-wheel drive. Operator licence required."],
  ["Compact wheel loader 0.8 m³", "loader", 165_00, 1800_00, "Pallet fork and bucket included."], ["Skid steer loader", "loader", 155_00, 1600_00, "High-flow hydraulics for attachments."],
  ["Plate compactor 90 kg", "compactor", 42_00, 300_00, "Petrol, 50 cm plate with water tank."], ["Trench roller", "compactor", 128_00, 1200_00, "Remote controlled, 82 cm drum."],
  ["Generator 20 kVA, silenced", "generator", 78_00, 800_00, "63 A and 32 A outlets, 10 hours per tank."], ["Generator 60 kVA on trailer", "generator", 139_00, 1500_00, "Road legal, automatic start."],
  ["Façade scaffold 100 m²", "scaffold", 65_00, 900_00, "Aluminium frames with planks, for self-assembly."], ["Mobile scaffold tower 7 m", "scaffold", 39_00, 350_00, "Assembled by two people in 20 minutes."],
  ["Concrete mixer 150 l", "concrete", 24_00, 150_00, "230 V, tips to both sides."], ["Concrete saw 400 mm", "concrete", 58_00, 450_00, "Petrol, wet cutting, blade wear charged separately."],
  ["Tipper trailer 2.7 t", "trailer", 49_00, 600_00, "Three-way tipper with electric pump."], ["Machine transporter 3.5 t", "trailer", 62_00, 700_00, "Ramps and lashing points included."],
];
const assets: { id: string; owner: (typeof orgs)[number] }[] = [];
for (const o of orgs.slice(1)) {
  if (o === renter) continue;
  const n = o === owner ? 7 : o.plan === "fleet" ? 12 : o.plan === "pro" ? 6 : 1 + Math.floor(rnd() * 3), from = Math.floor(rnd() * MODELS.length);
  for (let i = 0; i < n; i++) {
    const [t, c, rate, dep, d] = MODELS[(from + i * 3) % MODELS.length]!;
    const a = (await one(pool, "insert into assets(org_id,title,category,description,day_rate,deposit,instant,created_at) values($1,$2,$3,$4,$5,$6,$7,$8) returning id", [o.id, t, c, d, Math.round(rate * (0.88 + rnd() * 0.26) / 100) * 100, dep, o.plan !== "free" && rnd() < 0.4, new Date(+start + o.joined * 86_400_000 + i)]))!;
    assets.push({ id: a.id, owner: o });
  }
}
const COMMENTS = ["Clean machine, quick handover.", "Exactly as described.", "Started first time, easy pickup.", "Good condition, friendly team.", "Solid, though the tank was half empty."];
const live: { id: string; owner: Actor; renter: Actor; start: string; end: string; open: boolean; state: string }[] = [];
const quiet = async (p: Promise<unknown>) => { try { await p; return true; } catch (e) { if (e instanceof AppError) return false; throw e; } };

for (let d = 0; d <= WEEKS * 7; d++) {
  const at = new Date(Math.min(+start + d * 86_400_000, +now)), today = berlinDay(at), last = d === WEEKS * 7;
  for (const o of orgs) if (o.joined === d && o.plan !== "free") await changePlan(o.id, o.plan, at);
  await renewSubscriptions(at);
  for (const b of live) {
    if (b.state === "requested" && !last) b.state = rnd() < 0.9 && (await quiet(act(b.id, { do: "approve" }, b.owner, at))) ? "confirmed" : ((await quiet(act(b.id, { do: "decline" }, b.owner, at))), "gone");
    else if (b.state === "confirmed" && rnd() < 0.012) { await quiet(act(b.id, { do: "cancel" }, b.renter, at)); b.state = "gone"; }
    if (b.state === "confirmed" && b.start <= today) { await act(b.id, { do: "pickup" }, b.owner, at); b.state = "active"; }
    else if (b.state === "active" && b.end < today) { await act(b.id, { do: "return" }, b.owner, at); b.state = "returned"; }
    else if (b.state === "returned" && !last) {
      if (rnd() < 0.04) { await act(b.id, { do: "claim", amount: 50_00 + Math.floor(rnd() * 5) * 10_00, reason: "Bent guard rail and missing fuel cap" }, b.owner, at).catch(() => {}); b.state = "claimed"; }
      else { await quiet(act(b.id, { do: "complete" }, b.owner, at)); b.state = "done"; }
      if (b.state === "done" && rnd() < 0.6) await pool.query("insert into reviews select id,asset_id,$2,$3,$4 from bookings where id=$1 and status='completed' on conflict do nothing", [b.id, rnd() < 0.7 ? 5 : 4, pick(COMMENTS), at]);
    } else if (b.state === "claimed") { await quiet(act(b.id, { do: d > WEEKS * 7 - 8 ? "contest_claim" : "accept_claim" }, b.renter, at)); b.state = "gone"; }
  }
  for (let i = live.length - 1; i >= 0; i--) if (["gone", "done"].includes(live[i]!.state)) live.splice(i, 1);
  const demand = 1.5 + (d / (WEEKS * 7)) * 4;
  for (let i = 0; i < Math.floor(demand + rnd()); i++) {
    const a = pick(assets), r = rnd() < 0.15 ? renter : pick(orgs.slice(2));
    if (a.owner === r || a.owner.joined > d || r.joined > d) continue;
    const from = addDays(today, 1 + Math.floor(rnd() * 12)), end = addDays(from, pick([0, 1, 2, 2, 4, 4, 6, 9, 13]));
    try { const b = await createBooking({ assetId: a.id, start: from, end, protection: rnd() < 0.45, card: "test_ok" }, r.actor, at); live.push({ id: b.id, state: b.status, owner: a.owner.actor, renter: r.actor, start: from, end, open: true }); }
    catch (e) { if (!(e instanceof AppError && e.status === 409)) throw e; }
  }
  await sweep(at);
  if (d % 7 === 6) for (const o of orgs) if (o !== owner || d < WEEKS * 7 - 21) await tx((db) => payout(db, o.id, at));
}

// Make sure the three demo accounts each have something to do.
const mine = assets.filter((a) => a.owner === owner), today = berlinDay(now);
await pool.query("update assets set instant=false where id = any($1)", [mine.slice(0, 2).map((a) => a.id)]);
for (const [i, a] of mine.slice(0, 2).entries()) for (let off = 10 + i * 4; off < 120; off++)
  if (await quiet(createBooking({ assetId: a.id, start: addDays(today, off), end: addDays(today, off + 3 + i), protection: i === 0, card: "test_ok", note: "We need it on site by 7 am if possible." }, renter.actor, now))) break;
async function history(a: string, daysAgo: number, reason: string, contest: boolean) {
  for (let off = daysAgo; off < daysAgo + 150; off++) {
    const t0 = new Date(+now - (off + 3) * 86_400_000), d0 = berlinDay(t0); let b;
    try { b = await createBooking({ assetId: a, start: d0, end: addDays(d0, 1), protection: false, card: "test_ok" }, renter.actor, t0); } catch (e) { if (e instanceof AppError) continue; throw e; }
    const t2 = new Date(+t0 + 2 * 86_400_000), late = new Date(Math.max(+t2, +now - 2 * 86_400_000));
    if (b.status === "requested") await act(b.id, { do: "approve" }, owner.actor, t0);
    await act(b.id, { do: "pickup" }, owner.actor, t0); await act(b.id, { do: "return" }, owner.actor, late);
    await act(b.id, { do: "claim", amount: 120_00, reason }, owner.actor, late);
    if (contest) await act(b.id, { do: "contest_claim" }, renter.actor, late);
    return;
  }
}
await history(mine[2]!.id, 1, "Hydraulic hose damaged, photos taken at return", true);
await history(mine[3]!.id, 1, "Scratched side panel, needs repainting", false);

// An extension waiting for the owner, and a teammate with fewer rights.
for (const a of mine.slice(4)) {
  let b; try { b = await createBooking({ assetId: a.id, start: addDays(today, 130), end: addDays(today, 132), protection: true, card: "test_ok" }, renter.actor, now); } catch (e) { if (e instanceof AppError) continue; throw e; }
  if (b.status === "requested") await act(b.id, { do: "approve" }, owner.actor, now);
  await act(b.id, { do: "extend", end: addDays(today, 135) }, renter.actor, now); break;
}
await pool.query("insert into users(org_id,email,name,password_hash,role) values($1,'viewer@leihwerk.example','Nilu Viewer',$2,'viewer')", [owner.id, hash]);
await pool.query("delete from emails"); // nobody should get mail about invented history

const c = (await one(pool, "select (select count(*) from orgs) orgs,(select count(*) from assets) assets,(select count(*) from bookings) bookings,(select sum(amount) from entries) sum, (select count(*) from journals) journals"))!;
console.log(`Seeded ${c.orgs} companies, ${c.assets} machines, ${c.bookings} bookings, ${c.journals} journals (ledger sum ${c.sum}).`);
await pool.end();
