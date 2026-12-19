import { addDays, berlinDay, PLANS, PLAN_ORDER, type PlanId } from "@leihwerk/core";
import { one, pool, rows, tx, type Db } from "./db.ts";
import { AppError } from "./errors.ts";
import { invoiceSubscription } from "./invoices.ts";
import { payout, postSubscription } from "./ledger.ts";

const PERIOD = 30;
/** Over the new plan's limit, the oldest listings stay online and the rest are paused, never deleted. */
async function pauseExcess(db: Db, org: string, plan: PlanId) {
  const max = PLANS[plan].maxListings;
  if (max !== null) await db.query("update assets set active=false where org_id=$1 and active and id not in (select id from assets where org_id=$1 and active order by created_at, id limit $2)", [org, max]);
}
/** Upgrades start and are charged at once. Downgrades wait for the end of the period that is already paid. */
export async function changePlan(org: string, plan: PlanId, now = new Date()): Promise<{ plan: PlanId; nextPlan: PlanId | null; periodEnd: string | null }> {
  return tx(async (db) => {
    const o = (await one(db, "select * from orgs where id=$1 for update", [org]))!;
    if (o.plan === plan) {
      if (!o.next_plan) throw new AppError(409, "You are already on this plan");
      await db.query("update orgs set next_plan=null where id=$1", [org]);
      return { plan, nextPlan: null, periodEnd: o.period_end };
    }
    if (PLAN_ORDER.indexOf(plan) < PLAN_ORDER.indexOf(o.plan)) {
      await db.query("update orgs set next_plan=$2 where id=$1", [org, plan]);
      return { plan: o.plan, nextPlan: plan, periodEnd: o.period_end };
    }
    const today = berlinDay(now), end = addDays(today, PERIOD);
    await postSubscription(db, org, plan, today, PLANS[plan].monthly, now);
    await invoiceSubscription(db, org, PLANS[plan].name, today, end, PLANS[plan].monthly, now);
    await db.query("update orgs set plan=$2, next_plan=null, period_end=$3 where id=$1", [org, plan, end]);
    return { plan, nextPlan: null, periodEnd: end };
  });
}
export async function renewSubscriptions(now = new Date()): Promise<void> {
  const today = berlinDay(now);
  for (const { id } of await rows<{ id: string }>(pool, "select id from orgs where period_end <= $1", [today])) await tx(async (db) => {
    const o = (await one(db, "select * from orgs where id=$1 for update", [id]))!;
    if (!o.period_end || o.period_end > today) return; // another worker was faster
    const plan = (o.next_plan ?? o.plan) as PlanId;
    if (plan === "free") await db.query("update orgs set plan='free', next_plan=null, period_end=null where id=$1", [id]);
    else {
      await postSubscription(db, id, plan, o.period_end, PLANS[plan].monthly, now);
      await invoiceSubscription(db, id, PLANS[plan].name, o.period_end, addDays(o.period_end, PERIOD), PLANS[plan].monthly, now);
      await db.query("update orgs set plan=$2, next_plan=null, period_end=$3 where id=$1", [id, plan, addDays(o.period_end, PERIOD)]);
    }
    if (plan !== o.plan) await pauseExcess(db, id, plan);
  });
}
export const requestPayout = async (org: string, now = new Date()) => {
  const amount = await tx((db) => payout(db, org, now));
  if (!amount) throw new AppError(409, "There is nothing to pay out yet");
  return { amount };
};
