"use client";
import { useState } from "react";
import { ErrorNote, useAction } from "@/components/ui";
import { api } from "@/lib/api";
export default function Forgot() {
  const [email, setEmail] = useState(""), [sent, setSent] = useState(false), a = useAction();
  return <div className="mx-auto max-w-sm space-y-6"><h1 className="title">Reset your password</h1>{sent ? <p role="status">If there is an account for {email}, we have sent a link to it. It works for one hour.</p> : <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void a.run(async () => { await api("/forgot", { email }); setSent(true); }); }}><div><label className="label" htmlFor="email">Email</label><input id="email" className="field" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></div><ErrorNote>{a.error}</ErrorNote><button className="btn btn-main w-full" disabled={a.busy}>Send link</button></form>}</div>;
}
