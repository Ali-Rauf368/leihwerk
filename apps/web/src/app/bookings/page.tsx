"use client";
import clsx from "clsx";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useMe } from "@/components/shell";
import { Empty, Load, MachineIcon, Status } from "@/components/ui";
import { dayFmt, eur, useApi, useLive } from "@/lib/api";
export default function Bookings() {
  const [side, setSide] = useState<"renting" | "lending" | null>(null), { reload: reloadMe } = useMe();
  const fleet = useApi<any[]>("/fleet");
  useEffect(() => { if (fleet.data && !side) setSide(fleet.data.length ? "lending" : "renting"); }, [fleet.data, side]);
  const l = useApi<any[]>(side && `/bookings?side=${side}`); useLive(() => { void l.reload(); void reloadMe(); });
  if (fleet.error) return <Load error={fleet.error} />;
  return <div className="space-y-6"><div className="flex items-end justify-between gap-3"><h1 className="title">Bookings</h1><Link className="btn" href="/invoices">Invoices</Link></div>
    <div className="inline-flex rounded-md border border-line bg-card p-1" role="group" aria-label="Show">{([["lending", "My machines"], ["renting", "I'm renting"]] as const).map(([k, t]) => <button key={k} aria-pressed={side === k} onClick={() => setSide(k)} className={clsx("rounded px-4 py-1.5 text-sm font-medium", side === k ? "bg-ink text-page" : "text-soft")}>{t}</button>)}</div>
    {!l.data || l.stale ? <Load error={l.error} /> : !l.data.length ? <Empty title={side === "renting" ? "You haven't rented anything yet" : "No bookings for your machines yet"}><Link className="underline" href={side === "renting" ? "/search" : "/fleet"}>{side === "renting" ? "Find a machine" : "Go to My fleet"}</Link></Empty>
      : <ul className="card divide-y divide-line">{l.data.map((b) => <li key={b.id}><Link href={`/bookings/${b.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-page"><MachineIcon category={b.category} className="h-6 w-6 text-soft" /><span className="min-w-0 flex-1 basis-48"><span className="block truncate font-medium">{b.title}</span><span className="block text-sm text-soft">{b.other}, {dayFmt(b.start_day)}{b.end_day !== b.start_day && ` to ${dayFmt(b.end_day)}`}</span></span><Status s={b.status} /><span className="num w-28 text-right text-sm font-medium">{eur(b.amount)}</span></Link></li>)}</ul>}
    <p className="text-sm text-soft">Amounts exclude VAT.</p>
  </div>;
}
