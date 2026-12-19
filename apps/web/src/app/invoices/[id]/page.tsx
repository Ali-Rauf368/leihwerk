"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Load } from "@/components/ui";
import { eur, useApi } from "@/lib/api";
export default function Invoice() {
  const { id } = useParams<{ id: string }>(), { data: i, error } = useApi(`/invoices/${id}`);
  if (!i) return <Load error={error} />;
  const Party = ({ p }: { p: any }) => <address className="whitespace-pre-line text-sm not-italic">{[p.name, p.address || "Address missing", p.vat_id && `VAT ID ${p.vat_id}`].filter(Boolean).join("\n")}</address>;
  return <div className="mx-auto max-w-2xl space-y-4"><div className="no-print flex justify-between"><Link className="text-sm text-soft hover:underline" href="/invoices">All invoices</Link><button className="btn btn-main" onClick={() => print()}>Print or save as PDF</button></div>
    <article className="card space-y-8 p-8"><div className="flex flex-wrap justify-between gap-6"><div><h1 className="text-2xl font-bold">Invoice</h1><p className="num mt-1">{i.number}</p></div><dl className="text-sm"><div className="flex gap-3"><dt className="text-soft">Date</dt><dd>{new Date(i.at).toLocaleDateString("en-GB", { dateStyle: "long", timeZone: "Europe/Berlin" })}</dd></div><div className="flex gap-3"><dt className="text-soft">Period</dt><dd>{i.period}</dd></div></dl></div>
      <div className="grid gap-6 sm:grid-cols-2"><div><h2 className="mb-1 text-sm text-soft">From</h2><Party p={i.issuer} /></div><div><h2 className="mb-1 text-sm text-soft">To</h2><Party p={i.recipient} /></div></div>
      <table className="w-full text-sm"><thead><tr className="border-b border-ink text-left"><th className="py-2">Description</th><th className="py-2 text-right">Net</th></tr></thead><tbody>{i.lines.map((l: any) => <tr key={l.text} className="border-b border-line"><td className="py-2">{l.text}</td><td className="num py-2 text-right">{eur(l.net)}</td></tr>)}</tbody>
        <tfoot className="num text-right"><tr><td className="pt-3">Net</td><td className="pt-3">{eur(i.net)}</td></tr><tr><td>VAT, {i.vat_bp / 100}%</td><td>{eur(i.vat)}</td></tr><tr className="text-base font-bold"><td className="pt-1">Total</td><td className="pt-1">{eur(i.gross)}</td></tr></tfoot></table>
      <p className="text-sm">{i.kind === "commission" ? "Already deducted from your payout." : "Already paid by card through Leihwerk."}{i.kind === "rental" && " Issued by Leihwerk on behalf of the owner."}</p></article></div>;
}
