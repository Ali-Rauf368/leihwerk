import { berlinDay, bp, VAT_BP, vatOf, type Quote, type Refund } from "@leihwerk/core";
import { one, type Db } from "./db.ts";

interface Line { text: string; net: number }
const PLATFORM = { name: process.env.COMPANY_NAME ?? "Leihwerk (demo company)", address: process.env.COMPANY_ADDRESS ?? "Musterstraße 1, 50667 Köln", vat_id: process.env.COMPANY_VAT_ID ?? "DE000000000" };
const party = (db: Db, org: string) => one(db, "select name,address,vat_id,city from orgs where id=$1", [org]);

/** The counter row stays locked until the transaction ends, so a series has no gaps even if a transaction fails. */
async function issue(db: Db, i: { key: string; kind: string; booking?: string; issuer: string | null; recipient: string; lines: Line[]; vatBp: number; vat: number; period: string; at: Date }) {
  const lines = i.lines.filter((l) => l.net !== 0), net = lines.reduce((s, l) => s + l.net, 0);
  if (net <= 0 || (await one(db, "select 1 from invoices where key=$1", [i.key]))) return;
  const series = `${i.issuer ? `R-${i.issuer.slice(0, 8).toUpperCase()}` : "LW"}-${berlinDay(i.at).slice(0, 4)}`;
  const { n } = (await one<{ n: number }>(db, "insert into invoice_counters values($1,1) on conflict (series) do update set n=invoice_counters.n+1 returning n", [series]))!;
  await db.query("insert into invoices(key,number,kind,booking_id,issuer_org,recipient_org,issuer,recipient,lines,period,net,vat_bp,vat,gross,at) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)",
    [i.key, `${series}-${String(n).padStart(5, "0")}`, i.kind, i.booking ?? null, i.issuer, i.recipient, i.issuer ? await party(db, i.issuer) : PLATFORM, await party(db, i.recipient), JSON.stringify(lines), i.period, net, i.vatBp, i.vat, net + i.vat, i.at]);
}
type B = { id: string; owner_org: string; renter_org: string; start_day: string; end_day: string; title: string; quote: Quote };
// The owner's series is always locked before the platform's, so two closings can't block each other.
export async function invoiceRental(db: Db, b: B, at: Date) {
  const q = b.quote, v = vatOf(q), late = q.late ?? 0, base = { booking: b.id, vatBp: q.vatBp ?? 0, period: `${b.start_day} to ${b.end_day}`, at };
  await issue(db, { ...base, key: `rental:${b.id}`, kind: "rental", issuer: b.owner_org, recipient: b.renter_org, vat: v.rental, lines: [{ text: `Rental of ${b.title}, ${q.days} ${q.days === 1 ? "day" : "days"}`, net: q.rental - late }, { text: `Late return, ${q.lateDays ?? 0} ${q.lateDays === 1 ? "day" : "days"}`, net: late }] });
  await issue(db, { ...base, key: `service:${b.id}`, kind: "service", issuer: null, recipient: b.renter_org, vat: v.fees, lines: [{ text: "Service fee", net: q.serviceFee }, { text: "Damage protection", net: q.protection }] });
  await issue(db, { ...base, key: `commission:${b.id}`, kind: "commission", issuer: null, recipient: b.owner_org, vat: v.commission, lines: [{ text: `Commission, ${q.commissionBp / 100}% of ${b.title}`, net: q.commission }] });
}
export async function invoiceCancellation(db: Db, b: B, r: Refund, at: Date) {
  const q = b.quote, rate = q.vatBp ?? 0, base = { booking: b.id, vatBp: rate, period: `${b.start_day} to ${b.end_day}, cancelled`, at }, fee = q.serviceFee - r.feeRefund;
  await issue(db, { ...base, key: `rental:${b.id}`, kind: "rental", issuer: b.owner_org, recipient: b.renter_org, vat: bp(r.rentalKept, rate), lines: [{ text: `Cancellation of ${b.title}`, net: r.rentalKept }] });
  await issue(db, { ...base, key: `service:${b.id}`, kind: "service", issuer: null, recipient: b.renter_org, vat: bp(fee, rate), lines: [{ text: "Service fee", net: fee }] });
  await issue(db, { ...base, key: `commission:${b.id}`, kind: "commission", issuer: null, recipient: b.owner_org, vat: bp(r.commission, rate), lines: [{ text: `Commission, ${q.commissionBp / 100}% of the cancellation fee`, net: r.commission }] });
}
export const invoiceSubscription = (db: Db, org: string, plan: string, from: string, to: string, net: number, at: Date) =>
  issue(db, { key: `sub:${org}:${from}:${plan}`, kind: "subscription", issuer: null, recipient: org, vatBp: VAT_BP, vat: bp(net, VAT_BP), period: `${from} to ${to}`, at, lines: [{ text: `${plan} plan, 30 days`, net }] });
