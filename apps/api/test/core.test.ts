import assert from "node:assert/strict";
import { test } from "node:test";
import { berlinDay, cancellation, comparePlans, DEFAULT_ASSUMPTIONS, project, quote, suggestRate, unitEconomics } from "@leihwerk/core";

const base = { dayRate: 100_00, deposit: 1000_00, start: "2026-03-28", end: "2026-04-03", protection: true, ownerPlan: "pro" as const };
test("a quote counts both end days, across the clock change, and adds up", () => {
  const q = quote(base);
  assert.equal(q.days, 7); assert.equal(q.rental, 616_00); assert.equal(q.serviceFee, 30_80); assert.equal(q.protection, 49_28);
  assert.equal(q.total, 696_08); assert.equal(q.deposit, 300_00); assert.equal(q.commission + q.ownerNet, q.rental);
  assert.throws(() => quote({ ...base, end: "2026-03-27" }), RangeError);
});
test("cancellation tiers sit exactly at 7 and 2 days", () => {
  const q = quote(base), r = (d: string) => cancellation(q, "renter", d, base.start).refundBp;
  assert.deepEqual(["2026-03-21", "2026-03-22", "2026-03-26", "2026-03-27"].map(r), [10_000, 5000, 5000, 0]);
  assert.equal(cancellation(q, "owner", "2026-03-28", base.start).total, q.total);
});
test("plan advice switches at the break-even volume and respects listing limits", () => {
  assert.equal(comparePlans(1500_00, 2).best, "free"); assert.equal(comparePlans(1600_00, 2).best, "pro");
  assert.equal(comparePlans(5600_00, 2).best, "fleet"); assert.equal(comparePlans(0, 4).best, "pro");
});
test("price suggestions need three comparables and move at most 15%", () => {
  assert.equal(suggestRate([1, 2], 1), null); assert.equal(suggestRate([90_00, 100_00, 500_00], 1)!.rate, 115_00); assert.equal(suggestRate([90_00, 100_00, 500_00], 0)!.rate, 85_00);
});
test("the projection reports no break-even when there is none", () => {
  const p = project(DEFAULT_ASSUMPTIONS);
  assert.equal(p.rows.length, 36);
  if (p.breakEvenMonth) { assert.ok(p.rows[p.breakEvenMonth - 1]!.result >= 0); assert.ok(p.rows[p.breakEvenMonth - 2]!.result < 0); }
  assert.equal(project({ ...DEFAULT_ASSUMPTIONS, fixedCosts: 1e12 }).breakEvenMonth, null);
  assert.equal(unitEconomics({ ...DEFAULT_ASSUMPTIONS, churn: 0 }).ltv, null);
});
test("the business day follows Berlin, not UTC", () => assert.equal(berlinDay(new Date("2026-07-01T22:30:00Z")), "2026-07-02"));
