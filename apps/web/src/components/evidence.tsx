"use client";
import { ErrorNote, useAction } from "@/components/ui";
import { api, eur, timeFmt, upload, useApi } from "@/lib/api";
const VERDICT: Record<string, string> = { during_rental: "Damage probably happened during this rental", before_rental: "Damage was probably there before", no_damage_visible: "The claimed damage isn't visible", unclear: "The photos don't settle it" };
export function Evidence({ booking: b, reload }: { booking: any; reload: () => Promise<void> }) {
  const a = useAction(), open = { handover: ["confirmed", "active"], return: ["active", "returned", "claimed"] };
  const add = (stage: string, el: HTMLInputElement) => { const files = [...(el.files ?? [])]; void a.run(async () => { try { for (const f of files) await upload(`/bookings/${b.id}/photos/${stage}`, f); } finally { el.value = ""; await reload(); } }); };
  return <section className="space-y-4"><div><h2 className="font-semibold">Condition photos</h2><p className="text-sm text-soft">Photos from both sides count as evidence if there is a damage claim. They can't be changed or removed.</p></div>
    {(["handover", "return"] as const).map((s) => { const list = b.photos.map((p: any, i: number) => ({ ...p, i })).filter((p: any) => p.stage === s), can = b.role !== "staff" && open[s].includes(b.status); return (list.length > 0 || can) && <div key={s} className="card p-4"><h3 className="text-sm font-medium">{s === "handover" ? "At handover" : "At return"}</h3>
      {list.length ? <ul className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3">{list.map((p: any, n: number) => <li key={p.id} className="text-xs text-soft"><a href={`/api/photos/${p.id}`} target="_blank"><img src={`/api/photos/${p.id}`} alt={`${s === "handover" ? "Handover" : "Return"} photo ${n + 1} by ${p.by}`} className="mb-1 h-32 w-full rounded object-cover" /></a>{s === "handover" ? "Handover" : "Return"} {n + 1}, {p.by}, {timeFmt(p.at)}</li>)}</ul> : <p className="mt-1 text-sm text-soft">No photos yet.</p>}
      {can && <input type="file" accept="image/*" multiple disabled={a.busy} aria-label={`Add ${s} photos`} className="mt-3 max-w-full text-sm" onChange={(e) => add(s, e.currentTarget)} />}</div>; })}<ErrorNote>{a.error}</ErrorNote></section>;
}
export function Assessment({ booking: b, reload }: { booking: any; reload: () => Promise<void> }) {
  const a = useAction(), { data: meta } = useApi("/meta"), r = b.assessment?.result, hasReturn = b.photos.some((p: any) => p.stage === "return");
  // The assistant numbers photos by stage, then time; show the same names as the photo list.
  const sorted = [...b.photos].sort((x: any, y: any) => x.stage.localeCompare(y.stage)), name = (n: number) => { const p = sorted[n - 1]; return p ? `${p.stage === "handover" ? "Handover" : "Return"} ${sorted.slice(0, n).filter((q: any) => q.stage === p.stage).length}` : ""; };
  return <section className="card space-y-4 p-5"><div><h2 className="font-semibold">AI damage check</h2><p className="text-sm text-soft">Compares the handover and return photos. It can be wrong, and you decide the claim.</p></div>
    {r && <div className="space-y-3"><p className="text-lg font-semibold">{VERDICT[r.verdict]}</p><p className="text-sm text-soft">Confidence: {r.confidence}. Supported amount: {r.low === r.high ? eur(r.low) : `${eur(r.low)} to ${eur(r.high)}`} of {eur(b.claim_amount)}.</p><p>{r.summary}</p>
      {!!r.findings.length && <ul className="ml-5 list-disc space-y-1 text-sm">{r.findings.map((f: any, i: number) => <li key={i}>{f.text} <span className="text-soft">({f.photos.map(name).filter(Boolean).join(", ")})</span></li>)}</ul>}
      {!!r.questions.length && <div className="text-sm"><p className="font-medium">Worth asking</p><ul className="ml-5 list-disc text-soft">{r.questions.map((q: string) => <li key={q}>{q}</li>)}</ul></div>}
      {b.photos.length > b.assessment.photos && <p className="text-sm">New photos were added after this check.</p>}</div>}
    {b.claim_status === "contested" && (!hasReturn ? <p className="text-sm text-soft">There are no return photos, so there is nothing to compare.</p> : meta?.ai === false ? <p className="text-sm text-soft">The AI features are not set up on this server yet.</p> : <button className="btn" disabled={a.busy} onClick={() => a.run(async () => { await api(`/ai/assess/${b.id}`, {}); await reload(); })}>{a.busy ? "Comparing photos…" : r ? "Check again" : "Compare the photos"}</button>)}<ErrorNote>{a.error}</ErrorNote></section>;
}
