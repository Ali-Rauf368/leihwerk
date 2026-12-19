"use client";
import { addDays, rentalDays } from "@leihwerk/core";
import clsx from "clsx";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useMe } from "@/components/shell";
import { ErrorNote, Load, MachineIcon, Row, useAction } from "@/components/ui";
import { api, CATEGORY, dayFmt, eur, useApi } from "@/lib/api";

function Calendar({ today, busy, start, end, pick }: { today: string; busy: { from: string; to: string }[]; start: string; end: string; pick: (d: string) => void }) {
  const [offset, setOffset] = useState(0);
  const [y, m] = today.split("-").map(Number) as [number, number];
  // Dates can arrive from the search page: open the month they are in.
  useEffect(() => { if (start >= today) { const [sy, sm] = start.split("-").map(Number) as [number, number]; setOffset(Math.min(11, (sy - y) * 12 + sm - m)); } }, [start, today, y, m]);
  const first = new Date(Date.UTC(y, m - 1 + offset, 1)), f = first.toISOString().slice(0, 10), count = new Date(Date.UTC(y, m + offset, 0)).getUTCDate(), lead = (first.getUTCDay() + 6) % 7;
  return <div><div className="mb-2 flex items-center justify-between"><button className="btn px-3 py-1" disabled={offset === 0} onClick={() => setOffset(offset - 1)} aria-label="Previous month">‹</button><p className="text-sm font-semibold" aria-live="polite">{first.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })}</p><button className="btn px-3 py-1" disabled={offset >= 11} onClick={() => setOffset(offset + 1)} aria-label="Next month">›</button></div>
    <div className="grid grid-cols-7 gap-1 text-center text-xs text-soft">{["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((d) => <span key={d}>{d}</span>)}</div>
    <div className="mt-1 grid grid-cols-7 gap-1">{Array.from({ length: lead }, (_, i) => <span key={i} />)}{Array.from({ length: count }, (_, i) => { const d = addDays(f, i), taken = busy.some((b) => d >= b.from && d <= b.to), on = start && d >= start && d <= (end || start);
      return <button key={d} disabled={d < today || taken} aria-pressed={!!on} aria-label={`${dayFmt(d)}${taken ? ", booked" : ""}`} onClick={() => pick(d)} className={clsx("num h-9 rounded text-sm", on ? "bg-brand font-semibold text-[#191919]" : taken ? "text-soft line-through opacity-60" : d < today ? "opacity-30" : "hover:bg-page")}>{i + 1}</button>; })}</div></div>;
}
export default function Asset() {
  const { id } = useParams<{ id: string }>(), router = useRouter(), { me } = useMe(), a = useApi(`/assets/${id}`), { data: meta } = useApi("/meta");
  const [start, setStart] = useState(""), [end, setEnd] = useState(""), [protection, setProtection] = useState(true), [note, setNote] = useState(""), [card, setCard] = useState("test_ok"), [q, setQ] = useState<any>(null), [key, setKey] = useState("");
  const act = useAction();
  useEffect(() => { const u = new URLSearchParams(location.search), ok = (x: string | null) => (x && /^\d{4}-\d\d-\d\d$/.test(x) ? x : ""); setStart(ok(u.get("start"))); setEnd(ok(u.get("end"))); }, []);
  // A new key per distinct request: pressing the button twice can't create two bookings.
  useEffect(() => setKey(Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("")), [start, end, protection, card, note]);
  const [quoteError, setQuoteError] = useState("");
  useEffect(() => { setQ(null); setQuoteError(""); if (!start || !end) return; let live = true; api("/quote", { assetId: id, start, end, protection }).then((x) => live && setQ(x), (e) => live && setQuoteError(e.message)); return () => { live = false; }; }, [id, start, end, protection]);
  if (!a.data || !meta) return <Load error={a.error} />;
  const d = a.data, clash = start && end && d.busy.some((b: any) => b.from <= end && b.to >= start);
  const pick = (x: string) => { if (!start || end || x < start) { setStart(x); setEnd(""); } else setEnd(x); };
  const own = me?.org_id === d.org_id;
  return <div className="grid gap-8 lg:grid-cols-[1fr_22rem]">
    <div className="space-y-8"><div><Link href="/search" className="text-sm text-soft hover:underline">All machines</Link><div className="mt-3 flex items-start gap-4"><span className="rounded-lg bg-brand p-3 text-[#191919]"><MachineIcon category={d.category} className="h-9 w-9" /></span><div><h1 className="title">{d.title}</h1><p className="text-soft">{CATEGORY[d.category]} from {d.owner}, {d.city}</p></div></div>{!!d.photos.length && <ul className="mt-5 grid grid-cols-2 gap-3">{d.photos.map((p: string, i: number) => <li key={p} className={i === 0 ? "col-span-2" : ""}><img src={`/api/photos/${p}`} alt={`${d.title}, photo ${i + 1}`} className={clsx("w-full rounded-lg object-cover", i === 0 ? "max-h-96" : "h-40")} /></li>)}</ul>}<p className="mt-5 max-w-prose whitespace-pre-line">{d.description}</p></div>
      <section className="card max-w-md p-5"><h2 className="mb-3 font-semibold">{!start ? "Choose the first day" : !end ? "Now choose the last day" : `${dayFmt(start)} to ${dayFmt(end)}`}</h2><Calendar today={meta.today} busy={d.busy} start={start} end={end} pick={pick} /></section>
      <section><h2 className="font-semibold">Reviews</h2>{d.reviews.length ? <ul className="mt-2 divide-y divide-line">{d.reviews.map((r: any, i: number) => <li key={i} className="py-3 text-sm"><p className="font-medium">{r.stars} of 5, {r.name}</p>{r.comment && <p className="text-soft">{r.comment}</p>}</li>)}</ul> : <p className="mt-1 text-sm text-soft">Nobody has reviewed this machine yet.</p>}</section></div>
    <aside className="card h-fit space-y-4 p-5 lg:sticky lg:top-4"><p><strong className="num text-2xl">{eur(d.day_rate, 0)}</strong><span className="text-soft"> per day</span></p>
      {own ? <><p className="text-sm text-soft">This is your machine.</p><Link className="btn w-full" href="/fleet">Edit in My fleet</Link></> : !d.active ? <p className="text-sm text-soft">This machine is paused at the moment.</p> : <>
        <label className="flex gap-3 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4 accent-[#191919]" checked={protection} onChange={(e) => setProtection(e.target.checked)} /><span><span className="font-medium">Damage protection, 8%</span><br /><span className="text-soft">Lowers the deposit to 30%</span></span></label>
        {q ? <dl><Row k={`${q.days} ${q.days === 1 ? "day" : "days"} at ${eur(q.dayRate)}`} v={eur(q.gross)} />{q.discount > 0 && <Row k={`Longer rental, ${q.discountBp / 100}% off`} v={`−${eur(q.discount)}`} />}<Row k="Service fee" v={eur(q.serviceFee)} />{q.protection > 0 && <Row k="Protection" v={eur(q.protection)} />}<Row k="VAT, 19%" v={eur(q.vat)} /><Row strong k="Total" v={eur(q.payable)} /><Row k="Deposit, only reserved on your card" v={eur(q.deposit)} /></dl> : <p className="text-sm text-soft">{quoteError || "Choose your dates to see the full price."}</p>}
        {me ? <><div><label className="label" htmlFor="note">Message to the owner (optional)</label><textarea id="note" className="field" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></div>
          <div><label className="label" htmlFor="card">Test card</label><select id="card" className="field" value={card} onChange={(e) => setCard(e.target.value)}><option value="test_ok">Works</option><option value="test_declined">Is declined</option><option value="test_limit">Limit of €1,000</option></select></div>
          {clash && <ErrorNote>The machine is already booked on some of these days.</ErrorNote>}<ErrorNote>{act.error}</ErrorNote>
          <button className="btn btn-main w-full" disabled={!q || !!clash || act.busy || rentalDays(start, end) > 90} onClick={() => act.run(async () => { try { const b = await api("/bookings", { assetId: id, start, end, protection, note, card, requestKey: key }); router.push(`/bookings/${b.id}`); } catch (e) { void a.reload(); throw e; } })}>{d.instant ? "Book now" : "Send request"}</button>
          <p className="text-xs text-soft">{start && end && rentalDays(start, end) > 90 ? "Rentals can be at most 90 days long." : d.instant ? "You are charged now. Free cancellation until 7 days before the start." : "You are charged when the owner accepts. They have 24 hours to answer."}{" Returns more than one day late cost 125% of the daily price for each further day."}</p></>
          : <Link className="btn btn-main w-full" href={`/login?next=${encodeURIComponent(`/assets/${id}${start && end ? `?start=${start}&end=${end}` : ""}`)}`}>Sign in to book</Link>}</>}
    </aside></div>;
}
