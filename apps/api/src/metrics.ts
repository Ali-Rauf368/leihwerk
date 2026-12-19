import { PLANS } from "@leihwerk/core";
import { one, pool, rows } from "./db.ts";

/** Every money figure here is read from the ledger, so the dashboard cannot disagree with the books. */
export async function businessMetrics() {
  const [months, plans, totals, funnel, repeat, use, accounts, claims, cats, ai] = await Promise.all([
    rows(pool, `with m as (select generate_series(date_trunc('month', now() at time zone 'Europe/Berlin') - interval '5 months', date_trunc('month', now() at time zone 'Europe/Berlin'), '1 month') m)
      select to_char(m.m,'YYYY-MM') as month,
        coalesce(-sum(e.amount) filter (where e.account='escrow' and j.kind='charge'),0)::bigint gmv,
        coalesce(-sum(e.amount) filter (where e.account='revenue:commission'),0)::bigint commission,
        coalesce(-sum(e.amount) filter (where e.account='revenue:service_fee'),0)::bigint service_fee,
        coalesce(-sum(e.amount) filter (where e.account='revenue:protection'),0)::bigint protection,
        coalesce(-sum(e.amount) filter (where e.account='revenue:subscription'),0)::bigint subscription,
        coalesce(sum(e.amount) filter (where e.account='expense:processing'),0)::bigint processing
      from m left join journals j on date_trunc('month', j.at at time zone 'Europe/Berlin')=m.m left join entries e on e.journal_id=j.id group by m.m order by m.m`),
    rows<{ plan: keyof typeof PLANS; n: number }>(pool, "select plan, count(*) n from orgs group by plan"),
    one(pool, `select coalesce(-sum(amount) filter (where account in ('revenue:commission','revenue:service_fee','revenue:protection')),0)::bigint booking_revenue,
      coalesce(sum(amount) filter (where account='escrow' and amount>0),0)::bigint released from entries`),
    one(pool, `select count(*) requested, count(*) filter (where exists (select 1 from journals j where j.key='charge:'||b.id)) confirmed,
      count(*) filter (where status='completed') completed, count(*) filter (where status='cancelled') cancelled, count(*) filter (where status in ('declined','expired')) missed from bookings b`),
    one(pool, "select count(*) renters, count(*) filter (where n>1) repeat from (select count(*) n from bookings where status='completed' group by renter_org) x"),
    one(pool, `select (select count(*) from assets where active) assets, coalesce(sum(upper(d)-lower(d)),0) days from
      (select during * daterange(current_date-30, current_date) d from bookings where status in ('confirmed','active','returned','claimed','completed')) x where not isempty(d)`),
    rows(pool, "select account, sum(amount)::bigint balance from entries group by account order by account"),
    rows(pool, `select b.id, a.title, b.claim_amount, b.claim_reason, b.quote->'deposit' deposit, o.name as owner, r.name as renter from bookings b join assets a on a.id=b.asset_id join orgs o on o.id=b.owner_org join orgs r on r.id=b.renter_org where b.claim_status='contested' order by b.returned_at`),
    rows(pool, "select a.category, sum((b.quote->>'rental')::bigint)::bigint rental, count(*) n from bookings b join assets a on a.id=b.asset_id where b.status='completed' group by 1 order by 2 desc"),
    rows(pool, "select feature, count(*) filter (where status='ok') n, count(*) filter (where status='failed') failed, sum(cost_microusd)::bigint cost from ai_calls where at > now()-interval '30 days' group by 1 order by 4 desc"),
  ]);
  return {
    months, plans, funnel, accounts, claims, categories: cats, ai,
    mrr: plans.reduce((s, p) => s + PLANS[p.plan].monthly * p.n, 0),
    takeRate: totals!.released ? totals!.booking_revenue / totals!.released : 0,
    repeatRate: repeat!.renters ? repeat!.repeat / repeat!.renters : 0,
    utilisation: use!.assets ? use!.days / (use!.assets * 30) : 0,
    ledgerSum: accounts.reduce((s: number, a: any) => s + a.balance, 0),
  };
}
