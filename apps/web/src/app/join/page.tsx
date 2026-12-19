"use client";
import { useState } from "react";
import { ErrorNote, useAction } from "@/components/ui";
import { api } from "@/lib/api";
export default function Join() {
  const [name, setName] = useState(""), [password, setPassword] = useState(""), a = useAction();
  return <div className="mx-auto max-w-sm space-y-6"><h1 className="title">Join your team</h1><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void a.run(async () => { await api("/join", { token: location.hash.slice(1), name, password }); location.href = "/bookings"; }); }}><div><label className="label" htmlFor="name">Your name</label><input id="name" className="field" autoComplete="name" minLength={2} required value={name} onChange={(e) => setName(e.target.value)} /></div><div><label className="label" htmlFor="pw">Password (at least 10 characters)</label><input id="pw" className="field" type="password" autoComplete="new-password" minLength={10} required value={password} onChange={(e) => setPassword(e.target.value)} /></div><ErrorNote>{a.error}</ErrorNote><button className="btn btn-main w-full" disabled={a.busy}>Join</button></form></div>;
}
