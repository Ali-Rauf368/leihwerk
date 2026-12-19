"use client";
import Link from "next/link";
import { Empty, Load } from "@/components/ui";
import { eur, timeFmt, useApi } from "@/lib/api";
const KIND: Record<string, string> = { rental: "Rental", service: "Service fee", commission: "Commission", subscription: "Subscription" };
export default function Invoices() {
  const { data, error } = useApi<any[]>("/invoices");
  if (!data) return <Load error={error} />;
  return <div className="space-y-6"><div><h1 className="title">Invoices</h1><p className="mt-1 text-soft">Created when a rental is complete and when a subscription is charged.</p></div>
    {!data.length ? <Empty title="No invoices yet" /> : <div className="card overflow-x-auto"><table className="table"><thead><tr><th>Number</th><th>Date</th><th>For</th><th>From or to</th><th className="!text-right">Net</th><th className="!text-right">VAT</th><th className="!text-right">Total</th></tr></thead><tbody>{data.map((i) => <tr key={i.id}><td className="whitespace-nowrap"><Link className="font-medium underline" href={`/invoices/${i.id}`}>{i.number}</Link></td><td className="whitespace-nowrap">{timeFmt(i.at)}</td><td>{KIND[i.kind]}</td><td>{i.sent ? `To ${i.recipient}` : `From ${i.issuer}`}</td><td className="num text-right">{eur(i.net)}</td><td className="num text-right">{eur(i.vat)}</td><td className="num text-right font-medium">{eur(i.gross)}</td></tr>)}</tbody></table></div>}</div>;
}
