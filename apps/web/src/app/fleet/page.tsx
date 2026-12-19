"use client";
import { PLANS } from "@leihwerk/core";
import Link from "next/link";
import { useState } from "react";
import { useMe } from "@/components/shell";
import { Empty, ErrorNote, Load, MachineIcon, toCents, useAction } from "@/components/ui";
import { api, shrink, upload, CATEGORY, eur, pct, useApi } from "@/lib/api";

function Editor({ asset, done }: { asset: any; done: (saved: boolean) => void }) {
  const { me } = useMe(), a = useAction(), h = useAction(), paid = me?.plan !== "free";
  const [f, setF] = useState({ title: asset.title ?? "", category: asset.category ?? "excavator", description: asset.description ?? "", rate: asset.day_rate ? String(asset.day_rate / 100) : "", deposit: asset.id ? String(asset.deposit / 100) : "", instant: !!asset.instant, active: asset.active ?? true });
  const [hint, setHint] = useState<any>(null), rate = toCents(f.rate), dep = toCents(f.deposit);
  const ai = useAction(), [notes, setNotes] = useState(""), [file, setFile] = useState<File | null>(null), [missing, setMissing] = useState<string[]>([]), { data: meta } = useApi("/meta");
  const write = () => ai.run(async () => {
    const image = file ? await shrink(file).then((b) => new Promise<string>((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1]!); r.readAsDataURL(b); })) : undefined;
    const x = await api("/ai/listing", { notes, image });
    setF((o) => ({ ...o, title: x.title, category: x.category, description: x.description })); setHint(null); setMissing(x.missing);
  });
  const set = (k: keyof typeof f, v: string | boolean) => { setF({ ...f, [k]: v }); if (k === "category") setHint(null); };
  return <form className="card grid gap-4 p-5 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (rate === null || dep === null) return; void a.run(async () => { await api(asset.id ? `/fleet/${asset.id}` : "/fleet", { title: f.title, category: f.category, description: f.description, day_rate: rate, deposit: dep, instant: f.instant, active: f.active }, asset.id ? "PUT" : "POST"); done(true); }); }}>
    <h2 className="text-lg font-semibold sm:col-span-2">{asset.id ? "Edit machine" : "Add a machine"}</h2>
    <fieldset className="space-y-3 rounded-md bg-page p-4 sm:col-span-2" disabled={ai.busy || meta?.ai === false}><legend className="sr-only">Write the listing with AI</legend>
      <label className="label" htmlFor="notes">Let AI write the listing from your notes or a photo</label><textarea id="notes" className="field" rows={2} maxLength={2000} placeholder="kubota kx018, 2019, 3 buckets, new tracks" value={notes} onChange={(e) => setNotes(e.target.value)} />
      <div className="flex flex-wrap items-center gap-3"><input type="file" accept="image/*" aria-label="Photo of the machine or its type plate" className="max-w-full text-sm" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /><button type="button" className="btn ml-auto" disabled={!notes.trim() && !file} onClick={write}>{ai.busy ? "Writing…" : "Write listing"}</button></div>
      {meta?.ai === false && <p className="text-sm text-soft">The AI features are not set up on this server yet.</p>}<ErrorNote>{ai.error}</ErrorNote>
      {!!missing.length && <div className="text-sm" role="status"><p className="font-medium">Check the text below. Renters may also ask:</p><ul className="ml-5 list-disc text-soft">{missing.map((m) => <li key={m}>{m}</li>)}</ul></div>}</fieldset>
    <div><label className="label" htmlFor="t">Name</label><input id="t" className="field" required minLength={3} maxLength={120} value={f.title} onChange={(e) => set("title", e.target.value)} /></div>
    <div><label className="label" htmlFor="c">Type</label><select id="c" className="field" value={f.category} onChange={(e) => set("category", e.target.value)}>{Object.entries(CATEGORY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
    <div><label className="label" htmlFor="r">Price per day in €</label><input id="r" className="field" inputMode="decimal" required value={f.rate} onChange={(e) => set("rate", e.target.value)} />
      <div className="mt-2 text-sm text-soft">{!paid ? <>Price suggestions come with <Link className="underline" href="/earnings">Pro</Link>.</> : hint ? hint.suggestion ? <>Suggested: <button type="button" className="font-semibold text-ink underline" onClick={() => set("rate", String(hint.suggestion.rate / 100))}>{eur(hint.suggestion.rate, 0)}</button>. The median of {hint.comparables} similar listings is {eur(hint.suggestion.median, 0)}, and they were booked {pct(hint.utilisation, 0)} of the last 60 days.</> : "There are too few similar listings for a suggestion." : <button type="button" className="underline" disabled={h.busy} onClick={() => h.run(async () => setHint(await api(`/price-hint?category=${f.category}`)))}>Suggest a price</button>}{h.error && ` ${h.error}`}</div></div>
    <div><label className="label" htmlFor="d">Deposit in €</label><input id="d" className="field" inputMode="decimal" required value={f.deposit} onChange={(e) => set("deposit", e.target.value)} /></div>
    <div className="sm:col-span-2"><label className="label" htmlFor="x">Description</label><textarea id="x" className="field" rows={3} maxLength={2000} value={f.description} onChange={(e) => set("description", e.target.value)} /></div>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-[#191919]" checked={f.active} onChange={(e) => set("active", e.target.checked)} />Visible in the marketplace</label>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-[#191919]" disabled={!paid} checked={f.instant && paid} onChange={(e) => set("instant", e.target.checked)} />Book without my approval{!paid && " (Pro and Fleet)"}</label>
    {asset.id && <ListingPhotos id={asset.id} />}
    <div className="space-y-3 sm:col-span-2"><ErrorNote>{a.error}</ErrorNote><div className="flex gap-3"><button className="btn btn-main" disabled={a.busy || !rate || dep === null}>Save</button><button type="button" className="btn" onClick={() => done(false)}>Cancel</button></div></div></form>;
}
function ListingPhotos({ id }: { id: string }) {
  const { data, reload } = useApi(`/assets/${id}`), a = useAction();
  return <div className="sm:col-span-2"><p className="label">Photos, up to 5</p><ul className="flex flex-wrap gap-3">{data?.photos.map((p: string, i: number) => <li key={p}><img src={`/api/photos/${p}`} alt={`Photo ${i + 1}`} className="h-24 w-32 rounded object-cover" /><button type="button" className="mt-1 text-sm underline" disabled={a.busy} onClick={() => a.run(async () => { await api(`/photos/${p}`, undefined, "DELETE"); await reload(); })}>Remove photo {i + 1}</button></li>)}</ul>
    <input type="file" accept="image/*" aria-label="Add a listing photo" className="mt-2 max-w-full text-sm" disabled={a.busy || data?.photos.length >= 5} onChange={(e) => { const el = e.currentTarget, f = el.files?.[0]; if (f) void a.run(async () => { try { await upload(`/fleet/${id}/photos`, f); } finally { el.value = ""; await reload(); } }); }} /><div className="mt-2"><ErrorNote>{a.error}</ErrorNote></div></div>;
}
export default function Fleet() {
  const f = useApi<any[]>("/fleet"), { me } = useMe(), [edit, setEdit] = useState<any>(null);
  if (!f.data || !me) return <Load error={f.error} />;
  const plan = PLANS[me.plan], on = f.data.filter((a) => a.active).length;
  return <div className="space-y-6"><div className="flex flex-wrap items-end justify-between gap-4"><div><h1 className="title">My fleet</h1><p className="mt-1 text-soft">{on} active{plan.maxListings !== null && ` of ${plan.maxListings}`} on {plan.name}</p></div>{!edit && <button className="btn btn-main" onClick={() => setEdit({})}>Add a machine</button>}</div>
    {edit && <Editor key={edit.id ?? "new"} asset={edit} done={(s) => { setEdit(null); if (s) void f.reload(); }} />}
    {!f.data.length ? !edit && <Empty title="No machines yet">Add one and it appears in the marketplace straight away.</Empty> : <div className="card overflow-x-auto"><table className="table"><thead><tr><th>Machine</th><th className="!text-right">Per day</th><th className="!text-right">Booked, last 90 days</th><th className="!text-right">Earned in total</th><th><span className="sr-only">Edit</span></th></tr></thead>
      <tbody>{f.data.map((a) => <tr key={a.id} className={a.active ? "" : "text-soft"}><td><Link href={`/assets/${a.id}`} className="flex items-center gap-3 font-medium hover:underline"><MachineIcon category={a.category} className="h-5 w-5 shrink-0 text-soft" />{a.title}{!a.active && " (paused)"}</Link></td><td className="num text-right">{eur(a.day_rate, 0)}</td><td className="num text-right">{a.booked_days} days, {pct(a.booked_days / 90, 0)}</td><td className="num text-right">{eur(a.earned)}</td><td className="text-right"><button className="font-medium underline" onClick={() => { setEdit(a); scrollTo({ top: 0 }); }} aria-label={`Edit ${a.title}`}>Edit</button></td></tr>)}</tbody></table></div>}
  </div>;
}
