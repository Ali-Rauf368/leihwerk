import { FEES, PLANS, PLAN_ORDER } from "@leihwerk/core";
import Link from "next/link";
const pc = (b: number) => `${b / 100}%`;
export default function Home() {
  return <div className="space-y-16">
    <section className="grid gap-8 pt-6 md:grid-cols-[3fr_2fr] md:items-end">
      <div><h1 className="font-display text-5xl font-bold leading-[1.02] tracking-tight sm:text-6xl">The digger you need is two streets away, standing idle.</h1>
        <p className="mt-5 max-w-xl text-lg text-soft">Rent machines from building firms near you by the day. Or put your own to work between jobs.</p>
        <div className="mt-7 flex flex-wrap gap-3"><Link className="btn btn-main px-5 py-3 text-base" href="/search">Find a machine</Link><Link className="btn px-5 py-3 text-base" href="/signup">List your machines</Link></div></div>
      <dl className="card divide-y divide-line">{[["The owner is paid after the return", "Your payment is held until the machine is back."], ["Dates can't be booked twice", "A request reserves the machine until the owner answers."], ["Damage is settled from the deposit", "If you disagree with a claim, our team decides."]].map(([a, b]) => <div key={a} className="p-4"><dt className="font-semibold">{a}</dt><dd className="mt-0.5 text-sm text-soft">{b}</dd></div>)}</dl>
    </section>
    <section id="pricing"><h2 className="title">What it costs</h2>
      <p className="mt-2 max-w-2xl text-soft">Renters pay a {pc(FEES.serviceBp)} service fee on the rental price. Damage protection is optional at {pc(FEES.protectionBp)} and cuts the deposit to {pc(FEES.protectedDepositBp)}. Owners choose a plan:</p>
      <div className="mt-6 grid gap-4 md:grid-cols-3">{PLAN_ORDER.map((id) => { const p = PLANS[id]; return <div key={id} className="card flex flex-col p-5">
        <h3 className="text-lg font-semibold">{p.name}</h3><p className="text-sm text-soft">{p.pitch}</p>
        <p className="mt-4"><span className="num font-display text-4xl font-bold">€{p.monthly / 100}</span><span className="text-soft"> every 30 days</span></p><p className="font-medium">plus {pc(p.commissionBp)} of each rental</p>
        <ul className="my-5 space-y-1.5 text-sm text-soft">{p.features.map((f) => <li key={f}>{f}</li>)}</ul><Link href="/signup" className="btn mt-auto">{id === "free" ? "Start for free" : `Start, then choose ${p.name}`}</Link></div>; })}</div>
      <p className="mt-4 text-sm text-soft">All prices exclude VAT.</p></section>
  </div>;
}
