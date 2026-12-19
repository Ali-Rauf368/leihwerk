"use client";
import Link from "next/link";
import { Chat } from "@/components/chat";
import { useMe } from "@/components/shell";
import { Load, MachineIcon } from "@/components/ui";
import { dayFmt, eur } from "@/lib/api";
export default function Planner() {
  const { me, ready } = useMe();
  if (!me) return <Load error={ready ? Object.assign(new Error(), { status: 401 }) : undefined} />;
  return <div className="mx-auto max-w-3xl space-y-6"><div><h1 className="title">Job planner</h1><p className="mt-1 text-soft">Describe the job and when it starts. You get machines that are free on those days.</p></div>
    <Chat path="/ai/plan" label="Your job" action="Find machines" busyText="Searching for free machines…" examples={["Dig a 20 m drainage trench, 80 cm deep, next week for 3 days. The gate is 1 m wide.", "Paint a two-storey house front, starting in 10 days, about two weeks", "Power for a site without mains for the first week of next month"]}
      extra={(d) => <>{d.dropped && <p className="text-sm text-soft">The suggested machines are no longer free. Ask again for others.</p>}<ul className="space-y-3">{d.picks.map((p: any) => <li key={p.id}><Link href={`/assets/${p.id}?start=${p.start}&end=${p.end}`} className="flex gap-4 rounded-lg border border-line p-4 hover:border-ink">{p.photo ? <img src={`/api/photos/${p.photo}`} alt="" className="h-16 w-16 shrink-0 rounded object-cover" /> : <MachineIcon category={p.category} className="h-9 w-9 shrink-0" />}<span className="min-w-0 flex-1"><span className="block font-semibold">{p.title}</span><span className="block text-sm text-soft">{p.owner}, {p.city}{p.km >= 1 && `, ${Math.round(p.km)} km away`}</span><span className="mt-1 block text-sm">{p.reason}</span><span className="mt-2 block text-sm"><strong className="num">{eur(p.total)}</strong> with protection, plus VAT, {dayFmt(p.start)} to {dayFmt(p.end)}</span></span></Link></li>)}</ul></>} /></div>;
}
