"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useMe } from "@/components/shell";
import { Empty, ErrorNote, Load, MachineIcon } from "@/components/ui";
import { CATEGORY, eur, useApi } from "@/lib/api";
const KEYS = ["q", "category", "city", "km", "start", "end", "sort"] as const;
export default function Search() {
  const { me, ready } = useMe(), { data: meta } = useApi("/meta");
  const [f, setF] = useState<Record<string, string> | null>(null);
  useEffect(() => { if (!ready || f) return; const u = new URLSearchParams(location.search); setF(Object.fromEntries(KEYS.map((k) => [k, u.get(k) ?? (k === "city" ? me?.city ?? "Köln" : k === "sort" ? "near" : "")]))); }, [ready, me, f]);
  const [query, setQuery] = useState<string | null>(null);
  useEffect(() => { if (!f) return; const t = setTimeout(() => {
    const v = Object.entries(f).filter(([k, x]) => x && (!["start", "end"].includes(k) || (f.start && f.end)));
    const s = new URLSearchParams(v).toString(); setQuery(s); history.replaceState(null, "", `?${s}`); }, 200); return () => clearTimeout(t); }, [f]);
  const { data, error } = useApi<any[]>(query === null ? null : `/assets?${query}`);
  const set = (k: string) => (e: { target: { value: string } }) => setF({ ...f!, [k]: e.target.value, ...(k === "start" && f!.end && f!.end < e.target.value ? { end: e.target.value } : {}) });
  if (!f) return <Load />;
  const dates = f.start && f.end ? `?start=${f.start}&end=${f.end}` : "";
  return <div className="space-y-6"><div className="flex flex-wrap items-end justify-between gap-3"><h1 className="title">Find machines</h1><Link className="btn" href={me ? "/planner" : "/login?next=/planner"}>Not sure what you need? Describe the job</Link></div>
    <form className="card grid grid-cols-2 gap-3 p-4 md:grid-cols-4" onSubmit={(e) => e.preventDefault()}>
      <div className="col-span-2"><label className="label" htmlFor="q">Machine or company</label><input id="q" className="field" type="search" maxLength={100} value={f.q} onChange={set("q")} /></div>
      <div><label className="label" htmlFor="city">Near</label><select id="city" className="field" value={f.city} onChange={set("city")}>{(meta?.cities ?? [f.city]).map((c: string) => <option key={c}>{c}</option>)}</select></div>
      <div><label className="label" htmlFor="km">Distance</label><select id="km" className="field" value={f.km} onChange={set("km")}><option value="">Any</option>{[25, 50, 100, 250].map((k) => <option key={k} value={k}>Up to {k} km</option>)}</select></div>
      <div><label className="label" htmlFor="start">From</label><input id="start" className="field" type="date" min={meta?.today} value={f.start} onChange={set("start")} /></div>
      <div><label className="label" htmlFor="end">Until</label><input id="end" className="field" type="date" min={f.start || meta?.today} value={f.end} onChange={set("end")} /></div>
      <div><label className="label" htmlFor="cat">Type</label><select id="cat" className="field" value={f.category} onChange={set("category")}><option value="">All</option>{Object.entries(CATEGORY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
      <div><label className="label" htmlFor="sort">Sort by</label><select id="sort" className="field" value={f.sort} onChange={set("sort")}><option value="near">Nearest</option><option value="price">Lowest price</option><option value="rating">Best rated</option></select></div>
    </form>
    {error && <ErrorNote>{error.message}</ErrorNote>}
    {!data ? !error && <Load /> : !data.length ? <Empty title="No machine matches">Try a larger distance, other dates or another type.</Empty> : <>
      <p className="text-sm text-soft" role="status">{data.length === 60 ? "The first 60 machines" : `${data.length} ${data.length === 1 ? "machine" : "machines"}`}{dates && " free on your dates"}</p>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{data.map((a) => <li key={a.id}><Link href={`/assets/${a.id}${dates}`} className="card flex h-full flex-col p-5 transition-colors hover:border-ink">
        {a.photo ? <img src={`/api/photos/${a.photo}`} alt="" loading="lazy" className="-mx-5 -mt-5 mb-0 h-40 w-[calc(100%+2.5rem)] max-w-none rounded-t-lg object-cover" /> : <MachineIcon category={a.category} className="h-9 w-9" />}<h2 className="mt-4 font-semibold">{a.title}</h2><p className="text-sm text-soft">{a.owner}, {a.city}{a.km >= 1 && `, ${Math.round(a.km)} km away`}</p>
        <p className="mt-1 text-sm text-soft">{a.reviews ? `${a.stars.toFixed(1)} of 5 from ${a.reviews} ${a.reviews === 1 ? "review" : "reviews"}` : "No reviews yet"}</p>
        <p className="mt-auto flex items-end justify-between pt-5"><span><strong className="num text-xl">{eur(a.day_rate, 0)}</strong><span className="text-sm text-soft"> per day</span></span>{a.instant && <span className="text-xs font-semibold">Instant booking</span>}</p></Link></li>)}</ul></>}
  </div>;
}
