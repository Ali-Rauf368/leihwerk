import { addDays, addLateFee, berlinDay, cancellation, extendQuote, lateDays, quote, vatOf, rentalDays, type Day, type PlanId, type Quote } from "@leihwerk/core";
import { one, pool, rows, tx, type Db } from "./db.ts";
import { AppError, notFound } from "./errors.ts";
import { postCancellation, postCharge, postCompletion, postDamage } from "./ledger.ts";
import { invoiceCancellation, invoiceRental } from "./invoices.ts";
import { APP_URL, emailTeam } from "./mail.ts";
import { enqueue } from "./webhooks.ts";
import { payments } from "./payments.ts";
import { publish } from "./live.ts";

export interface Actor { userId: string | null; orgId: string; name: string; admin: boolean; role: Role }
export type Role = "manager" | "dispatcher" | "viewer"
export const SYSTEM: Actor = { userId: null, orgId: "", name: "Leihwerk", admin: true, role: "manager" };
export const REQUEST_TTL_HOURS = 24, INSPECTION_HOURS = 48, CLAIM_REPLY_DAYS = 5, MAX_DAYS = 90;

export interface Booking {
  id: string; asset_id: string; owner_org: string; renter_org: string; start_day: Day; end_day: Day; status: string; quote: Quote;
  protection: boolean; card_ref: string; claim_amount: number | null; claim_reason: string | null; claim_status: string | null; claim_settled: number | null; extend_to: Day | null;
  created_at: Date; returned_at: Date | null;
}
const addHours = (d: Date, h: number) => new Date(+d + h * 3_600_000);
/** Who gets an email about what. Everything else is visible in the app and sent to webhooks. */
const MAIL: Record<string, ["owner" | "renter" | "both", string]> = {
  requested: ["owner", "New rental request"], confirmed: ["renter", "Your booking is confirmed"], declined: ["renter", "Your request was declined"], expired: ["both", "A request expired"], cancelled: ["both", "A booking was cancelled"],
  completed: ["both", "A rental is complete"], claim_opened: ["renter", "Damage was reported"], claim_contested: ["owner", "Your damage claim was contested"], claim_settled: ["both", "A damage claim was settled"],
  extension_requested: ["owner", "A renter wants to extend"], extended: ["renter", "Your rental is extended"], extension_declined: ["renter", "Your extension was declined"], late_fee: ["renter", "Late return"],
};
async function event(db: Db, id: string, at: Date, actor: Actor, kind: string, detail = "") {
  await db.query("insert into booking_events(booking_id,at,actor,kind,detail) values($1,$2,$3,$4,$5)", [id, at, actor.name, kind, detail]);
  const b = (await one(db, "select b.id,b.status,b.start_day,b.end_day,b.asset_id,b.owner_org,b.renter_org,a.title from bookings b join assets a on a.id=b.asset_id where b.id=$1", [id]))!;
  await enqueue(db, [b.owner_org, b.renter_org], `booking.${kind}`, { booking_id: id, status: b.status, machine_id: b.asset_id, machine: b.title, start: b.start_day, end: b.end_day });
  const m = MAIL[kind]; if (!m) return;
  for (const side of m[0] === "both" ? ["owner", "renter"] as const : [m[0]]) await emailTeam(db, b[`${side}_org`], `${m[1]}: ${b.title}`, `${b.title}, ${b.start_day} to ${b.end_day}\n${detail ? `${detail}\n` : ""}\n${APP_URL}/bookings/${id}`);
}
const notify = (db: Db, b: Pick<Booking, "id" | "owner_org" | "renter_org">) => publish(db, [b.owner_org, b.renter_org], { type: "booking", id: b.id });

/** Locks the booking so transitions on it run one after another, and hides bookings of other companies. */
async function lock(db: Db, id: string, actor: Actor): Promise<Booking> {
  const b = await one<Booking>(db, "select * from bookings where id=$1 for update", [id]);
  if (!b || (!actor.admin && b.owner_org !== actor.orgId && b.renter_org !== actor.orgId)) throw notFound("Booking");
  return b;
}
function need(b: Booking, actor: Actor, side: "owner" | "renter", from: string[], verb: string): void {
  if (actor.orgId !== (side === "owner" ? b.owner_org : b.renter_org) && actor !== SYSTEM) throw new AppError(403, `Only the ${side} can ${verb}`);
  if (!from.includes(b.status)) throw new AppError(409, `This booking is ${b.status}, so you can't ${verb} any more`);
}

export interface BookingInput { assetId: string; start: Day; end: Day; protection: boolean; note?: string; card: string; requestKey?: string }
export async function createBooking(i: BookingInput, actor: Actor, now = new Date()): Promise<{ id: string; status: string }> {
  const today = berlinDay(now);
  if (i.start < today) throw new AppError(400, "The start date is in the past");
  if (i.end < i.start) throw new AppError(400, "The end date must not be before the start date");
  if (rentalDays(i.start, i.end) > MAX_DAYS) throw new AppError(400, `Rentals can be at most ${MAX_DAYS} days long`);
  if (i.start > addDays(today, 365)) throw new AppError(400, "Bookings open one year ahead");
  const replay = async () => i.requestKey ? one<{ id: string; status: string }>(pool, "select id,status from bookings where renter_org=$1 and request_key=$2", [actor.orgId, i.requestKey]) : undefined;
  const earlier = await replay();
  if (earlier) return earlier;
  try {
    return await tx(async (db) => {
      const a = await one(db, "select a.*, o.plan from assets a join orgs o on o.id=a.org_id where a.id=$1 for share of a", [i.assetId]);
      if (!a || !a.active) throw notFound("Machine");
      if (a.org_id === actor.orgId) throw new AppError(400, "You can't rent your own machine");
      const q = quote({ dayRate: a.day_rate, deposit: a.deposit, start: i.start, end: i.end, protection: i.protection, ownerPlan: a.plan as PlanId });
      const b = (await one<{ id: string }>(db, `insert into bookings(asset_id,owner_org,renter_org,created_by,start_day,end_day,status,quote,protection,note,request_key,card_ref,created_at)
        values($1,$2,$3,$4,$5,$6,'requested',$7,$8,$9,$10,$11,$12) returning id`,
        [a.id, a.org_id, actor.orgId, actor.userId, i.start, i.end, q, i.protection, i.note ?? "", i.requestKey ?? null, i.card, now]))!;
      await event(db, b.id, now, actor, "requested");
      const parties = { id: b.id, owner_org: a.org_id as string, renter_org: actor.orgId };
      const instant = a.instant && a.plan !== "free";
      if (instant) await confirm(db, { ...parties, quote: q, card_ref: i.card }, SYSTEM, now, "Instant booking");
      await notify(db, parties);
      return { id: b.id, status: instant ? "confirmed" : "requested" };
    });
  } catch (e: any) {
    if (e.code === "23P01" || e.code === "40P01") throw new AppError(409, "Someone else has just booked this machine for those dates");
    if (e.code === "23505") { const r = await replay(); if (r) return r; } // the same request sent twice at once
    throw e;
  }
}

/** Money moves here: the card is charged and the rental goes into escrow. */
async function confirm(db: Db, b: Pick<Booking, "id" | "quote" | "card_ref">, actor: Actor, now: Date, detail = "") {
  const res = await payments.charge({ card: b.card_ref, amount: vatOf(b.quote).gross, hold: b.quote.deposit, key: `charge:${b.id}` });
  if (!res.ok) throw new AppError(402, `The renter's payment failed: ${res.reason}`);
  await db.query("update bookings set status='confirmed' where id=$1", [b.id]);
  await postCharge(db, `charge:${b.id}`, b.id, b.quote, now);
  await event(db, b.id, now, actor, "confirmed", detail);
}
const titleOf = async (db: Db, b: Booking) => (await one<{ title: string }>(db, "select title from assets where id=$1", [b.asset_id]))!.title;
async function complete(db: Db, b: Booking, actor: Actor, now: Date, detail = "") {
  await db.query("update bookings set status='completed', closed_at=$2, extend_to=null where id=$1", [b.id, now]);
  await postCompletion(db, b.id, b.owner_org, b.quote, now);
  await invoiceRental(db, { ...b, title: await titleOf(db, b) }, now);
  await event(db, b.id, now, actor, "completed", detail);
}
async function settle(db: Db, b: Booking, amount: number, actor: Actor, now: Date) {
  if (amount < 0 || amount > b.claim_amount!) throw new AppError(400, "The settlement must be between zero and the claimed amount");
  if (amount > 0) {
    const res = await payments.charge({ card: b.card_ref, amount, hold: 0, key: `damage:${b.id}`, fromHold: true });
    if (!res.ok) throw new AppError(402, `The deposit could not be charged: ${res.reason}`);
    await postDamage(db, b.id, b.owner_org, amount, now);
  }
  await db.query("update bookings set claim_status='settled', claim_settled=$2 where id=$1", [b.id, amount]);
  await event(db, b.id, now, actor, "claim_settled", `${(amount / 100).toFixed(2)} EUR charged to the deposit`);
  await complete(db, b, actor, now);
}

export type Action =
  | { do: "approve" | "decline" | "pickup" | "return" | "complete" | "cancel" | "accept_claim" | "contest_claim" | "approve_extension" | "decline_extension" }
  | { do: "extend"; end: Day }
  | { do: "claim"; amount: number; reason: string } | { do: "resolve"; amount: number };

/** A failed late payment must not stop the owner from confirming the return, so it is only recorded. */
async function chargeLate(db: Db, b: Booking, days: number, now: Date) {
  if (!days) return;
  const q = addLateFee(b.quote, days), due = vatOf(q).gross - vatOf(b.quote).gross, text = `${days} ${days === 1 ? "day" : "days"} late, ${(due / 100).toFixed(2)} EUR including VAT`;
  const res = await payments.charge({ card: b.card_ref, amount: due, hold: 0, key: `late:${b.id}` });
  if (!res.ok) return void (await event(db, b.id, now, SYSTEM, "late_fee", `${text}. Payment failed: ${res.reason}`));
  await db.query("update bookings set quote=$2 where id=$1", [b.id, q]);
  await postCharge(db, `late:${b.id}`, b.id, q, now, b.quote);
  await event(db, b.id, now, SYSTEM, "late_fee", text);
}

export async function act(id: string, action: Action, actor: Actor, now = new Date()): Promise<{ status: string }> {
  return tx(async (db) => {
    const b = await lock(db, id, actor), today = berlinDay(now);
    const set = async (status: string, kind = status, detail = "") => { await db.query("update bookings set status=$2 where id=$1", [id, status]); await event(db, id, now, actor, kind, detail); };
    switch (action.do) {
      case "approve":
        need(b, actor, "owner", ["requested"], "approve it");
        if (b.start_day < today) throw new AppError(409, "The start date has passed");
        await confirm(db, b, actor, now); break;
      case "decline":
        need(b, actor, "owner", ["requested"], "decline it"); await set("declined"); break;
      case "pickup":
        need(b, actor, "owner", ["confirmed"], "hand it over");
        if (today < b.start_day) throw new AppError(409, `The rental starts on ${b.start_day}`);
        await set("active"); break;
      case "return":
        need(b, actor, "owner", ["active"], "take it back");
        await db.query("update bookings set returned_at=$2, extend_to=null where id=$1", [id, now]); await set("returned");
        await chargeLate(db, b, lateDays(b.end_day, today), now); break;
      case "extend":
        need(b, actor, "renter", ["confirmed", "active"], "extend it");
        if (action.end <= b.end_day) throw new AppError(400, "Choose a day after the current end");
        if (rentalDays(b.start_day, action.end) > MAX_DAYS) throw new AppError(400, `Rentals can be at most ${MAX_DAYS} days long`);
        if (await one(db, "select 1 from bookings where asset_id=$1 and id<>$2 and status in ('requested','confirmed','active','returned','claimed','completed') and during && daterange($3::date,$4::date,'[]')", [b.asset_id, id, b.end_day, action.end])) throw new AppError(409, "The machine is already booked on one of those days");
        await db.query("update bookings set extend_to=$2 where id=$1", [id, action.end]); await event(db, id, now, actor, "extension_requested", `Until ${action.end}`); break;
      case "decline_extension":
        need(b, actor, "owner", ["confirmed", "active"], "decline the extension");
        if (!b.extend_to) throw new AppError(409, "There is no extension to decide");
        await db.query("update bookings set extend_to=null where id=$1", [id]); await event(db, id, now, actor, "extension_declined"); break;
      case "approve_extension": {
        need(b, actor, "owner", ["confirmed", "active"], "extend it");
        if (!b.extend_to) throw new AppError(409, "There is no extension to decide");
        const q = extendQuote(b.quote, b.start_day, b.extend_to), due = vatOf(q).gross - vatOf(b.quote).gross;
        // The dates change first: if someone else has booked them, the database refuses before any money moves.
        await db.query("update bookings set end_day=extend_to, extend_to=null, quote=$2 where id=$1", [id, q]);
        if (due > 0) {
          const res = await payments.charge({ card: b.card_ref, amount: due, hold: 0, key: `extend:${id}:${b.extend_to}` });
          if (!res.ok) throw new AppError(402, `The renter's payment failed: ${res.reason}`);
          await postCharge(db, `extend:${id}:${b.extend_to}`, id, q, now, b.quote);
        }
        await event(db, id, now, actor, "extended", `Until ${b.extend_to}. ${(due / 100).toFixed(2)} EUR charged, including VAT`); break;
      }
      case "complete":
        need(b, actor, "owner", ["returned"], "close it"); await complete(db, b, actor, now, actor === SYSTEM ? "No damage reported within 48 hours" : "No damage"); break;
      case "cancel": {
        const by = actor.orgId === b.renter_org ? "renter" : actor.orgId === b.owner_org ? "owner" : "platform";
        if (b.status === "requested" && by === "renter") { await set("cancelled", "cancelled", "Withdrawn before approval"); break; }
        if (b.status !== "confirmed") throw new AppError(409, `This booking is ${b.status}, so it can't be cancelled`);
        const r = cancellation(b.quote, by, today, b.start_day);
        const res = await payments.refund({ amount: r.gross, key: `cancel:${id}` });
        if (!res.ok) throw new AppError(502, "The refund failed, please try again");
        await postCancellation(db, id, b.owner_org, b.quote, r, now);
        await invoiceCancellation(db, { ...b, title: await titleOf(db, b) }, r, now);
        await db.query("update bookings set closed_at=$2, extend_to=null where id=$1", [id, now]);
        await set("cancelled", "cancelled", `By the ${by}. ${r.reason}: ${(r.gross / 100).toFixed(2)} EUR`); break;
      }
      case "claim":
        need(b, actor, "owner", ["returned"], "report damage");
        if (action.amount > b.quote.deposit) throw new AppError(400, `A claim can't exceed the deposit of ${(b.quote.deposit / 100).toFixed(2)} EUR`);
        await db.query("update bookings set claim_amount=$2, claim_reason=$3, claim_status='open' where id=$1", [id, action.amount, action.reason]);
        await set("claimed", "claim_opened", `${(action.amount / 100).toFixed(2)} EUR: ${action.reason}`); break;
      case "accept_claim":
        need(b, actor, "renter", ["claimed"], "accept the claim"); await settle(db, b, b.claim_amount!, actor, now); break;
      case "contest_claim":
        need(b, actor, "renter", ["claimed"], "contest the claim");
        if (b.claim_status !== "open") throw new AppError(409, "This claim is already with our team");
        await db.query("update bookings set claim_status='contested' where id=$1", [id]); await event(db, id, now, actor, "claim_contested"); break;
      case "resolve":
        if (!actor.admin) throw new AppError(403, "Only Leihwerk staff can decide a contested claim");
        if (b.status !== "claimed" || b.claim_status !== "contested") throw new AppError(409, "There is no contested claim to decide");
        if (b.owner_org === actor.orgId || b.renter_org === actor.orgId) throw new AppError(403, "You can't decide a claim your own company is part of");
        await settle(db, b, action.amount, actor, now); break;
    }
    await notify(db, b);
    return (await one<{ status: string }>(db, "select status from bookings where id=$1", [id]))!;
  }).catch((e) => { if (e.code === "23P01") throw new AppError(409, "The machine is already booked on one of those days"); throw e; });
}

/** Expires unanswered requests and closes rentals whose inspection window has run out. Safe to run anywhere, any number of times. */
export async function sweep(now = new Date()): Promise<number> {
  const stale = await rows<{ id: string }>(pool, "select id from bookings where status='requested' and (created_at < $1 or start_day < $2)", [addHours(now, -REQUEST_TTL_HOURS), berlinDay(now)]);
  for (const { id } of stale) await tx(async (db) => {
    const b = await lock(db, id, SYSTEM);
    if (b.status !== "requested") return;
    await db.query("update bookings set status='expired' where id=$1", [id]);
    await event(db, id, now, SYSTEM, "expired", "Not answered in time"); await notify(db, b);
  });
  const done = await rows<{ id: string }>(pool, "select id from bookings where status='returned' and returned_at < $1", [addHours(now, -INSPECTION_HOURS)]);
  for (const { id } of done) await act(id, { do: "complete" }, SYSTEM, now).catch((e) => { if (!(e instanceof AppError && e.status === 409)) throw e; });
  // A renter who never answers must not block the owner's money: the claim goes to our team.
  const silent = await rows<{ id: string }>(pool, `select b.id from bookings b where b.status='claimed' and b.claim_status='open'
    and exists (select 1 from booking_events e where e.booking_id=b.id and e.kind='claim_opened' and e.at < $1)`, [addHours(now, -24 * CLAIM_REPLY_DAYS)]);
  for (const { id } of silent) await tx(async (db) => {
    const b = await lock(db, id, SYSTEM);
    if (b.claim_status !== "open") return;
    await db.query("update bookings set claim_status='contested' where id=$1", [id]);
    await event(db, id, now, SYSTEM, "claim_escalated", "No answer from the renter"); await notify(db, b);
  });
  return stale.length + done.length + silent.length;
}
