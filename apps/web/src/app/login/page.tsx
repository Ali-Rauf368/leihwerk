"use client";
import Link from "next/link";
import { useState } from "react";
import { ErrorNote, useAction } from "@/components/ui";
import { api } from "@/lib/api";
const DEMO = [["owner@leihwerk.example", "Owner", "Approves requests, sees earnings"], ["renter@leihwerk.example", "Renter", "Books machines, answers a claim"], ["viewer@leihwerk.example", "Viewer", "Sees the owner's company, can't change it"], ["admin@leihwerk.example", "Staff", "Business figures, decides claims"]];
export default function Login() {
  const [email, setEmail] = useState(""), [password, setPassword] = useState(""), a = useAction();
  const go = (e: string, p: string) => a.run(async () => {
    await api("/login", { email: e, password: p });
    const next = new URLSearchParams(location.search).get("next");
    location.href = next && /^\/[a-z]/i.test(next) ? next : e.startsWith("admin@") ? "/business" : "/bookings";
  });
  return <div className="mx-auto max-w-sm space-y-6"><h1 className="title">Sign in</h1>
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void go(email, password); }}>
      <div><label className="label" htmlFor="email">Email</label><input id="email" className="field" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></div>
      <div><label className="label" htmlFor="pw">Password</label><input id="pw" className="field" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></div>
      <ErrorNote>{a.error}</ErrorNote><button className="btn btn-main w-full" disabled={a.busy}>Sign in</button></form>
    <p className="text-sm"><Link className="underline" href="/forgot">Forgot your password?</Link></p>
    <p className="text-sm text-soft">New here? <Link className="font-medium text-ink underline" href="/signup">Create an account</Link></p>
    <section className="border-t border-line pt-5"><h2 className="text-sm font-semibold">Try a demo account</h2><div className="mt-2 space-y-2">{DEMO.map(([e, n, d]) => <button key={e} className="btn w-full !justify-between" disabled={a.busy} onClick={() => go(e!, "leihwerk-demo")}><span>{n}</span><span className="font-normal text-soft">{d}</span></button>)}</div></section></div>;
}
