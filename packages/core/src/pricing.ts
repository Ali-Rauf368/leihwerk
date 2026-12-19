import { diffDays, rentalDays, type Day } from "./dates.ts";

/** All money is integer euro cents. All rates are basis points (100 bp = 1%). */
export type PlanId = "free" | "pro" | "fleet";
export interface Plan { id: PlanId; name: string; monthly: number; commissionBp: number; maxListings: number | null; aiRequests: number; pitch: string; features: string[] }

export const PLANS: Record<PlanId, Plan> = {
  free: { id: "free", name: "Starter", monthly: 0, commissionBp: 1500, maxListings: 3, aiRequests: 20, pitch: "Rent out what stands idle", features: ["3 active listings", "Online booking and payouts", "Deposit handling", "20 AI requests every 30 days"] },
  pro: { id: "pro", name: "Pro", monthly: 79_00, commissionBp: 1000, maxListings: 25, aiRequests: 200, pitch: "For firms with a yard", features: ["25 active listings", "Price suggestions", "Instant booking", "200 AI requests every 30 days"] },
  fleet: { id: "fleet", name: "Fleet", monthly: 299_00, commissionBp: 600, maxListings: null, aiRequests: 1000, pitch: "For rental companies", features: ["Unlimited listings", "Price suggestions", "Instant booking", "1,000 AI requests every 30 days", "API access and webhooks"] },
};
export const PLAN_ORDER: PlanId[] = ["free", "pro", "fleet"];

export const FEES = {
  serviceBp: 500,        // paid by the renter, on the rental price
  protectionBp: 800,     // optional, paid by the renter
  insurerShareBp: 7000,  // part of the protection premium passed on to the insurer
  protectedDepositBp: 3000, // with protection, the deposit drops to 30%
  processingBp: 140, processingFixed: 25, // what the payment provider charges us
};
export const VAT_BP = 1900, LATE_BP = 12_500, LATE_GRACE_DAYS = 1; // late days cost 125% of the daily price, after one free day
export const bp = (amount: number, rate: number): number => Math.round((amount * rate) / 10_000);
export const processingCost = (charge: number): number => (charge > 0 ? bp(charge, FEES.processingBp) + FEES.processingFixed : 0);

/** Longer rentals are cheaper per day. */
export const durationDiscountBp = (days: number): number => (days >= 28 ? 3000 : days >= 14 ? 2000 : days >= 7 ? 1200 : days >= 3 ? 500 : 0);

export interface Quote {
  days: number; dayRate: number; gross: number; discountBp: number; discount: number;
  rental: number; serviceFee: number; protection: number; total: number; deposit: number;
  commissionBp: number; commission: number; ownerNet: number;
  vatBp?: number; late?: number; lateDays?: number;
}
export function quote(i: { dayRate: number; deposit: number; start: Day; end: Day; protection: boolean; ownerPlan: PlanId }): Quote {
  const days = rentalDays(i.start, i.end);
  if (!Number.isInteger(days) || days < 1) throw new RangeError("The end date must not be before the start date");
  const gross = i.dayRate * days, discountBp = durationDiscountBp(days), discount = bp(gross, discountBp);
  const rental = gross - discount;
  const serviceFee = bp(rental, FEES.serviceBp), protection = i.protection ? bp(rental, FEES.protectionBp) : 0;
  const commissionBp = PLANS[i.ownerPlan].commissionBp, commission = bp(rental, commissionBp);
  return {
    days, dayRate: i.dayRate, gross, discountBp, discount, rental, serviceFee, protection,
    total: rental + serviceFee + protection,
    deposit: i.protection ? bp(i.deposit, FEES.protectedDepositBp) : i.deposit,
    commissionBp, commission, ownerNet: rental - commission, vatBp: VAT_BP,
  };
}
/** VAT per supply, each rounded once, the way the invoices show it. */
export function vatOf(q: Pick<Quote, "rental" | "serviceFee" | "protection" | "commission" | "vatBp">) {
  const r = q.vatBp ?? 0, rental = bp(q.rental, r), fees = bp(q.serviceFee + q.protection, r);
  return { rental, fees, commission: bp(q.commission, r), renter: rental + fees, gross: q.rental + q.serviceFee + q.protection + rental + fees };
}
const withCommission = (q: Quote): Quote => { const commission = bp(q.rental, q.commissionBp); return { ...q, commission, ownerNet: q.rental - commission, total: q.rental + q.serviceFee + q.protection }; };
/** A longer rental on the agreed terms. The bigger discount applies, but the total never drops below what was already agreed. */
export function extendQuote(q: Quote, start: Day, end: Day): Quote {
  const days = rentalDays(start, end), gross = q.dayRate * days, discountBp = durationDiscountBp(days), rental = Math.max(q.rental, gross - bp(gross, discountBp));
  return withCommission({ ...q, days, gross, discountBp, discount: gross - rental, rental, serviceFee: bp(rental, FEES.serviceBp), protection: q.protection > 0 ? bp(rental, FEES.protectionBp) : 0 });
}
export const lateDays = (end: Day, returned: Day): number => Math.max(0, diffDays(end, returned) - LATE_GRACE_DAYS);
export function addLateFee(q: Quote, days: number): Quote {
  const late = bp(q.dayRate * days, LATE_BP);
  return withCommission({ ...q, late, lateDays: days, rental: q.rental + late });
}

export interface Refund { gross: number; refundBp: number; rentalRefund: number; feeRefund: number; protectionRefund: number; total: number; rentalKept: number; commission: number; reason: string }
/** Renter cancels: free until 7 days before, half until 2 days before, then no rental refund. Owner or platform cancels: everything back. */
export function cancellation(q: Pick<Quote, "rental" | "serviceFee" | "protection" | "commissionBp" | "vatBp">, by: "renter" | "owner" | "platform", today: Day, start: Day): Refund {
  const lead = diffDays(today, start);
  const refundBp = by !== "renter" || lead >= 7 ? 10_000 : lead >= 2 ? 5000 : 0;
  const rentalRefund = bp(q.rental, refundBp), feeRefund = refundBp === 10_000 ? q.serviceFee : 0;
  const rentalKept = q.rental - rentalRefund;
  const r = q.vatBp ?? 0, feeKept = q.serviceFee - feeRefund, paid = q.rental + q.serviceFee + q.protection + bp(q.rental, r) + bp(q.serviceFee + q.protection, r);
  return {
    gross: paid - rentalKept - bp(rentalKept, r) - feeKept - bp(feeKept, r),
    refundBp, rentalRefund, feeRefund, protectionRefund: q.protection,
    total: rentalRefund + feeRefund + q.protection, rentalKept, commission: bp(rentalKept, q.commissionBp),
    reason: by !== "renter" ? "Full refund" : lead >= 7 ? "Free cancellation, 7 or more days before the start" : lead >= 2 ? "Half the rental is refunded, 2 to 6 days before the start" : "No rental refund, less than 2 days before the start",
  };
}

/** Monthly cost of each plan at a given rental volume; the cheapest one that fits the listings wins. */
export function comparePlans(monthlyRental: number, listings: number) {
  const options = PLAN_ORDER.map((id) => {
    const p = PLANS[id];
    return { plan: id, cost: p.monthly + bp(monthlyRental, p.commissionBp), fits: p.maxListings === null || listings <= p.maxListings };
  });
  const best = options.filter((o) => o.fits).reduce((a, b) => (b.cost < a.cost ? b : a));
  return { options, best: best.plan };
}

/** Median of comparable listings, moved by at most ±15% with how booked the category is. */
export function suggestRate(comparables: number[], utilisation: number): { rate: number; median: number; factor: number } | null {
  if (comparables.length < 3) return null;
  const s = [...comparables].sort((a, b) => a - b), m = s.length >> 1;
  const median = s.length % 2 ? s[m]! : Math.round((s[m - 1]! + s[m]!) / 2);
  const factor = Math.min(1.15, Math.max(0.85, 1 + (utilisation - 0.4) * 0.5));
  return { median, factor, rate: Math.round((median * factor) / 100) * 100 };
}
