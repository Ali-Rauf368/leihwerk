import { FEES, VAT_BP } from "./pricing.ts";

/** Assumptions for the planning model. Money in cents, rates as fractions per month unless named otherwise. */
export interface Assumptions {
  startOwners: number; newOwnersPerMonth: number; growth: number; churn: number;
  bookingsPerOwner: number; avgRental: number; commission: number; protectionUptake: number;
  subscriptionPerOwner: number; cac: number; fixedCosts: number; startCash: number;
}
export const DEFAULT_ASSUMPTIONS: Assumptions = {
  startOwners: 20, newOwnersPerMonth: 15, growth: 0.06, churn: 0.04,
  bookingsPerOwner: 1.5, avgRental: 460_00, commission: 0.12, protectionUptake: 0.45,
  subscriptionPerOwner: 25_00, cac: 600_00, fixedCosts: 32_000_00, startCash: 900_000_00,
};
export interface UnitEconomics { revenuePerBooking: number; processingPerBooking: number; contributionPerOwner: number; takeRate: number; ltv: number | null; ltvToCac: number | null; paybackMonths: number | null }

export function unitEconomics(a: Assumptions): UnitEconomics {
  const protection = a.avgRental * a.protectionUptake * (FEES.protectionBp / 10_000);
  const service = a.avgRental * (FEES.serviceBp / 10_000);
  const revenuePerBooking = a.avgRental * a.commission + service + protection * (1 - FEES.insurerShareBp / 10_000);
  const processingPerBooking = (a.avgRental + service + protection) * (1 + VAT_BP / 10_000) * (FEES.processingBp / 10_000) + FEES.processingFixed;
  const contributionPerOwner = (revenuePerBooking - processingPerBooking) * a.bookingsPerOwner + a.subscriptionPerOwner;
  const ltv = a.churn > 0 ? contributionPerOwner / a.churn : null;
  return {
    revenuePerBooking, processingPerBooking, contributionPerOwner,
    takeRate: a.avgRental > 0 ? revenuePerBooking / a.avgRental : 0,
    ltv, ltvToCac: ltv !== null && a.cac > 0 ? ltv / a.cac : null,
    paybackMonths: contributionPerOwner > 0 ? a.cac / contributionPerOwner : null,
  };
}
export interface Month { month: number; owners: number; gmv: number; revenue: number; result: number; cash: number }
export function project(a: Assumptions, months = 36) {
  const u = unitEconomics(a), rows: Month[] = [];
  let owners = a.startOwners, added = a.newOwnersPerMonth, cash = a.startCash;
  for (let month = 1; month <= months; month++) {
    owners = owners * (1 - a.churn) + added;
    const bookings = owners * a.bookingsPerOwner;
    const result = owners * u.contributionPerOwner - added * a.cac - a.fixedCosts;
    cash += result;
    rows.push({ month, owners, gmv: bookings * a.avgRental, revenue: bookings * u.revenuePerBooking + owners * a.subscriptionPerOwner, result, cash });
    added *= 1 + a.growth;
  }
  // Break-even means profitable from that month to the end, not one lucky month.
  const lastLoss = rows.findLastIndex((r) => r.result < 0);
  return { unit: u, rows, breakEvenMonth: lastLoss === rows.length - 1 ? null : lastLoss + 2, lowestCash: Math.min(a.startCash, ...rows.map((r) => r.cash)), cashOutMonth: rows.find((r) => r.cash < 0)?.month ?? null };
}
