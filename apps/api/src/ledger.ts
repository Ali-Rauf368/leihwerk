import { processingCost, type Quote, type Refund, FEES, bp, VAT_BP, vatOf } from "@leihwerk/core";
import { one, type Db } from "./db.ts";

/**
 * Accounts (debit +, credit −)
 *   cash              money at the payment provider
 *   escrow            rental money held for bookings that are not finished
 *   deferred_fees     service fees and protection collected but not yet earned
 *   vat_held          VAT collected for rentals that are not finished
 *   vat_payable       VAT we owe the tax office
 *   owner_payable     owed to an owner (per org)
 *   insurer_payable   premiums owed to the insurer
 *   revenue:*         commission, service_fee, protection, subscription
 *   expense:processing
 */
type Line = [account: string, amount: number, org?: string];
export async function post(db: Db, j: { key: string; kind: string; at: Date; booking?: string; org?: string }, lines: Line[]): Promise<boolean> {
  const row = await one<{ id: number }>(db, "insert into journals(key,kind,booking_id,org_id,at) values($1,$2,$3,$4,$5) on conflict (key) do nothing returning id", [j.key, j.kind, j.booking ?? null, j.org ?? null, j.at]);
  if (!row) return false; // already posted
  for (const [account, amount, org] of lines) if (amount !== 0) await db.query("insert into entries(journal_id,account,amount,org_id) values($1,$2,$3,$4)", [row.id, account, amount, org ?? null]);
  return true;
}
const processing = (charge: number): Line[] => { const c = processingCost(charge); return [["expense:processing", c], ["cash", -c]]; };

/** First payment, or the difference when a rental gets longer or comes back late. */
export function postCharge(db: Db, key: string, id: string, q: Quote, at: Date, before?: Quote) {
  const part = (f: (x: Quote) => number) => f(q) - (before ? f(before) : 0), v = part((x) => vatOf(x).renter), gross = part((x) => vatOf(x).gross);
  return post(db, { key, kind: "charge", booking: id, at }, [["cash", gross], ["escrow", -part((x) => x.rental)], ["deferred_fees", -part((x) => x.serviceFee + x.protection)], ["vat_held", -v], ...processing(gross)]);
}
export const postCompletion = (db: Db, id: string, owner: string, q: Quote, at: Date) => {
  const insurer = bp(q.protection, FEES.insurerShareBp), v = vatOf(q);
  return post(db, { key: `complete:${id}`, kind: "complete", booking: id, at }, [
    ["escrow", q.rental], ["revenue:commission", -q.commission],
    ["deferred_fees", q.serviceFee + q.protection], ["revenue:service_fee", -q.serviceFee],
    ["insurer_payable", -insurer], ["revenue:protection", -(q.protection - insurer)],
    // The owner owes the tax office the VAT on the rental and gets it with the payout, less the VAT on our commission.
    ["vat_held", v.renter], ["vat_payable", -(v.fees + v.commission)], ["owner_payable", -(q.ownerNet + v.rental - v.commission), owner],
  ]);
};
export const postCancellation = (db: Db, id: string, owner: string, q: Quote, r: Refund, at: Date) => {
  const rate = q.vatBp ?? 0, fee = q.serviceFee - r.feeRefund, vFee = bp(fee, rate), vCommission = bp(r.commission, rate);
  return post(db, { key: `cancel:${id}`, kind: "cancel", booking: id, at }, [
    ["escrow", q.rental], ["deferred_fees", q.serviceFee + q.protection], ["vat_held", vatOf(q).renter], ["cash", -r.gross],
    ["revenue:commission", -r.commission], ["revenue:service_fee", -fee], ["vat_payable", -(vFee + vCommission)],
    ["owner_payable", -(r.rentalKept + bp(r.rentalKept, rate) - r.commission - vCommission), owner],
  ]);
};
/** Damage is charged against the renter's deposit hold and goes to the owner in full. */
export const postDamage = (db: Db, id: string, owner: string, amount: number, at: Date) =>
  post(db, { key: `damage:${id}`, kind: "damage", booking: id, at }, [["cash", amount], ["owner_payable", -amount, owner], ...processing(amount)]);
export const postSubscription = (db: Db, org: string, plan: string, period: string, amount: number, at: Date) =>
  post(db, { key: `sub:${org}:${period}:${plan}`, kind: "subscription", org, at }, [["cash", amount + bp(amount, VAT_BP)], ["revenue:subscription", -amount], ["vat_payable", -bp(amount, VAT_BP)], ...processing(amount + bp(amount, VAT_BP))]);

export async function balance(db: Db, org: string): Promise<number> {
  return (await one<{ b: number }>(db, "select coalesce(-sum(amount),0)::bigint b from entries where account='owner_payable' and org_id=$1", [org]))!.b;
}
export async function payout(db: Db, org: string, at: Date): Promise<number> {
  await db.query("select 1 from orgs where id=$1 for update", [org]); // one payout at a time per org
  const due = await balance(db, org);
  if (due <= 0) return 0;
  const n = (await one<{ n: number }>(db, "select count(*) n from journals where kind='payout' and org_id=$1", [org]))!.n;
  await post(db, { key: `payout:${org}:${n + 1}`, kind: "payout", org, at }, [["owner_payable", due, org], ["cash", -due]]);
  return due;
}
