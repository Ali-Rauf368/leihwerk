"use client";
import { addDays } from "@leihwerk/core";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { Assessment, Evidence } from "@/components/evidence";
import { useMe } from "@/components/shell";
import { ErrorNote, Load, Row, Status, toCents, useAction } from "@/components/ui";
import { api, dayFmt, eur, timeFmt, useApi, useLive } from "@/lib/api";
const EVENT: Record<string, string> = { requested: "Request sent", confirmed: "Confirmed and paid", active: "Handed over", returned: "Returned", completed: "Completed", declined: "Declined", expired: "Expired", cancelled: "Cancelled", claim_opened: "Damage reported", claim_contested: "Claim contested", claim_escalated: "Claim passed to Leihwerk", claim_settled: "Claim settled", extension_requested: "Extension requested", extended: "Rental extended", extension_declined: "Extension declined", late_fee: "Late return" };
export default function BookingPage() {
  const { id } = useParams<{ id: string }>(), b = useApi(`/bookings/${id}`), { reload: reloadMe } = useMe(), a = useAction();
  const [amount, setAmount] = useState(""), [reason, setReason] = useState(""), [claiming, setClaiming] = useState(false), [cancelling, setCancelling] = useState(false), [stars, setStars] = useState(5), [comment, setComment] = useState(""), [extending, setExtending] = useState(false), [until, setUntil] = useState("");
  useLive(() => void b.reload());
  if (!b.data) return <Load error={b.error} />;
  const d = b.data, q = d.quote, owner = d.role === "owner", renter = d.role === "renter";
  const send = (body: object) => a.run(async () => { try { await api(`/bookings/${id}/actions`, body); setClaiming(false); setCancelling(false); setExtending(false); } finally { await b.reload(); void reloadMe(); } });
  const Btn = ({ d: what, main, children }: { d: string; main?: boolean; children: string }) => <button className={main ? "btn btn-main" : "btn"} disabled={a.busy} onClick={() => send({ do: what })}>{children}</button>;
  const cents = toCents(amount);
  const amountField = (max: number, label: string) => <div><label className="label" htmlFor="amt">{label}, up to {eur(max)}</label><input id="amt" className="field" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>;
  const next: Record<string, string> = {
    requested: owner ? "Accept or decline. The request expires 24 hours after it was sent." : `${d.owner} has 24 hours to answer. You haven't been charged.`,
    confirmed: owner ? (d.today < d.start_day ? `Hand the machine over on ${dayFmt(d.start_day)}.` : "Hand the machine over and confirm it here.") : `Pick it up in ${d.city} on ${dayFmt(d.start_day)}.`,
    active: owner ? `Due back on ${dayFmt(d.end_day)}. Confirm when it has returned.` : `Bring it back by ${dayFmt(d.end_day)}.`,
    returned: owner ? "Check the machine. Without a damage report, the booking closes after 48 hours and you are paid." : "The owner has 48 hours to check the machine.",
    claimed: d.claim_status === "contested" ? "Our team is reviewing the claim and will decide the amount." : renter ? "Accept the claim, or contest it and our team decides. After 5 days without an answer it goes to our team." : `Waiting for ${d.renter} to answer the claim.`,
    completed: owner ? "Your share is in your balance." : "This rental is finished.", declined: "You haven't been charged. The dates are free again.", expired: "The request wasn't answered in time. Nobody was charged.", cancelled: "The dates are free again.",
  };
  return <div className="grid gap-8 lg:grid-cols-[1fr_22rem]"><div className="space-y-6">
    <div><Link href={d.role === "staff" ? "/business" : "/bookings"} className="text-sm text-soft hover:underline">{d.role === "staff" ? "Business" : "All bookings"}</Link><h1 className="title mt-2">{d.title}</h1><p className="mt-1 text-soft">{dayFmt(d.start_day)} to {dayFmt(d.end_day)}. {d.renter} rents from {d.owner}.</p></div>
    <section className="card space-y-4 p-5"><Status s={d.status} /><p>{next[d.status]}</p>
      {d.claim_amount && <div className="border-l-4 border-bad pl-3 text-sm"><p className="font-medium">Claim for {eur(d.claim_amount)}{d.claim_settled !== null && `, settled at ${eur(d.claim_settled)}`}</p><p className="text-soft">{d.claim_reason}</p></div>}
      <div className="flex flex-wrap gap-3">
        {owner && d.status === "requested" && <><Btn d="approve" main>Accept request</Btn><Btn d="decline">Decline</Btn></>}
        {owner && d.status === "confirmed" && d.today >= d.start_day && <Btn d="pickup" main>Confirm handover</Btn>}
        {owner && d.status === "active" && <Btn d="return" main>Confirm return</Btn>}
        {owner && d.status === "returned" && !claiming && <><Btn d="complete" main>No damage, close booking</Btn><button className="btn" onClick={() => setClaiming(true)}>Report damage</button></>}
        {renter && d.claim_status === "open" && <><Btn d="accept_claim" main>{`Accept and pay ${eur(d.claim_amount)}`}</Btn><Btn d="contest_claim">Contest the claim</Btn></>}
        {renter && d.status === "requested" && <Btn d="cancel">Withdraw request</Btn>}
        {renter && ["confirmed", "active"].includes(d.status) && !d.extension && !extending && <button className="btn" onClick={() => setExtending(true)}>Extend rental</button>}
        {!cancelling && d.cancellation && <button className="btn" onClick={() => setCancelling(true)}>Cancel booking</button>}
      </div>
      {d.extension && <div className="space-y-3 border-t border-line pt-4 text-sm"><p>{owner ? `${d.renter} wants to keep the machine until ${dayFmt(d.extension.to)}. They pay ${eur(d.extension.cost)} more, including VAT.` : `${renter ? "You" : d.renter} asked to extend until ${dayFmt(d.extension.to)} for ${eur(d.extension.cost)} more, including VAT. ${d.owner} has to agree.`}</p>{owner && <div className="flex gap-3"><Btn d="approve_extension" main>Accept extension</Btn><Btn d="decline_extension">Decline extension</Btn></div>}</div>}
      {extending && <form className="space-y-3 border-t border-line pt-4" onSubmit={(e) => { e.preventDefault(); void send({ do: "extend", end: until }); }}><div><label className="label" htmlFor="until">New last day</label><input id="until" className="field" type="date" required min={addDays(d.end_day, 1)} value={until} onChange={(e) => setUntil(e.target.value)} /></div><p className="text-sm text-soft">You see the extra cost after asking. You pay only if the owner agrees.</p><div className="flex gap-3"><button className="btn btn-main" disabled={a.busy || !until}>Ask to extend</button><button type="button" className="btn" onClick={() => setExtending(false)}>Back</button></div></form>}
      {cancelling && d.cancellation && <div className="space-y-3 border-t border-line pt-4 text-sm"><p>{d.cancellation.reason}. {renter ? "You get" : "The renter gets"} <strong>{eur(d.cancellation.total)}</strong> back.</p><div className="flex gap-3"><Btn d="cancel" main>Cancel this booking</Btn><button className="btn" onClick={() => setCancelling(false)}>Keep it</button></div></div>}
      {claiming && d.status === "returned" && <form className="space-y-3 border-t border-line pt-4" onSubmit={(e) => { e.preventDefault(); if (cents) void send({ do: "claim", amount: cents, reason }); }}>{amountField(q.deposit, "Repair cost")}<div><label className="label" htmlFor="why">What is damaged? (at least 10 characters)</label><textarea id="why" className="field" rows={3} required minLength={10} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} /></div><div className="flex gap-3"><button className="btn btn-main" disabled={a.busy || !cents || cents < 100 || cents > q.deposit}>Send claim</button><button type="button" className="btn" onClick={() => setClaiming(false)}>Back</button></div></form>}
      {d.role === "staff" && d.claim_status === "contested" && <form className="space-y-3 border-t border-line pt-4" onSubmit={(e) => { e.preventDefault(); if (cents !== null) void send({ do: "resolve", amount: cents }); }}>{amountField(d.claim_amount, "Amount the renter pays")}<button className="btn btn-main" disabled={a.busy || cents === null || cents > d.claim_amount}>Decide claim</button></form>}
      {renter && d.status === "completed" && (d.stars ? <p className="text-sm text-soft">You gave {d.stars} of 5.</p> : <form className="space-y-3 border-t border-line pt-4" onSubmit={(e) => { e.preventDefault(); void a.run(async () => { await api(`/bookings/${id}/review`, { stars, comment }); await b.reload(); }); }}><div><label className="label" htmlFor="stars">How was the machine?</label><select id="stars" className="field" value={stars} onChange={(e) => setStars(+e.target.value)}>{["5, very good", "4, good", "3, okay", "2, poor", "1, very poor"].map((t, i) => <option key={t} value={5 - i}>{t}</option>)}</select></div><div><label className="label" htmlFor="cm">Comment (optional)</label><textarea id="cm" className="field" rows={2} maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)} /></div><button className="btn" disabled={a.busy}>Post review</button></form>)}
      <ErrorNote>{a.error}</ErrorNote></section>
    {d.role === "staff" && d.claim_amount && <Assessment booking={d} reload={b.reload} />}
    {["confirmed", "active", "returned", "claimed", "completed"].includes(d.status) && <Evidence booking={d} reload={b.reload} />}
    {d.note && <section><h2 className="font-semibold">Message from {d.renter}</h2><p className="mt-1 whitespace-pre-line text-soft">{d.note}</p></section>}
    <section><h2 className="font-semibold">History</h2><ol className="mt-3 space-y-4 border-l-2 border-line pl-5">{d.events.map((e: any, i: number) => <li key={i} className="relative text-sm"><span aria-hidden className="absolute -left-[26px] top-1.5 h-2.5 w-2.5 rounded-full bg-ink ring-4 ring-page" /><p className="font-medium">{EVENT[e.kind] ?? e.kind}</p><p className="text-soft">{timeFmt(e.at)}, {e.actor}</p>{e.detail && <p>{e.detail}</p>}</li>)}</ol></section></div>
    <aside className="card h-fit p-5"><h2 className="mb-2 font-semibold">{owner ? "What you earn" : "Price"}</h2><dl><Row k={`${q.days} ${q.days === 1 ? "day" : "days"} at ${eur(q.dayRate)}`} v={eur(q.gross)} />{q.discount > 0 && <Row k={`Longer rental, ${q.discountBp / 100}% off`} v={`−${eur(q.discount)}`} />}
      {q.late > 0 && <Row k={`Late return, ${q.lateDays} ${q.lateDays === 1 ? "day" : "days"}`} v={eur(q.late)} />}
      {owner ? <><Row k={`Commission, ${q.commissionBp / 100}%`} v={`−${eur(q.commission)}`} /><Row strong k="Your share" v={eur(q.ownerNet)} /><Row k="VAT on the rental, less VAT on commission" v={eur(q.vat)} /><Row k="Paid to you" v={eur(q.payable)} /></> : <><Row k="Service fee" v={eur(q.serviceFee)} />{q.protection > 0 && <Row k="Protection" v={eur(q.protection)} />}<Row k="VAT" v={eur(q.vat)} /><Row strong k="Total" v={eur(q.payable)} /></>}<Row k="Deposit" v={eur(q.deposit)} /></dl>{!!d.invoices.length && <div className="mt-4 border-t border-line pt-3 text-sm"><h3 className="font-medium">Invoices</h3><ul>{d.invoices.map((i: any) => <li key={i.id}><Link className="underline" href={`/invoices/${i.id}`}>{i.number}</Link></li>)}</ul></div>}</aside></div>;
}
