"use client";
import { useState } from "react";
import { ErrorNote, useAction } from "@/components/ui";
import { api } from "@/lib/api";
export default function Reset() {
  const [password, setPassword] = useState(""), a = useAction();
  // The token sits behind the #, which browsers never send to a server or log.
  return <div className="mx-auto max-w-sm space-y-6"><h1 className="title">Choose a new password</h1><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void a.run(async () => { await api("/reset", { token: location.hash.slice(1), password }); location.href = "/bookings"; }); }}><div><label className="label" htmlFor="pw">New password (at least 10 characters)</label><input id="pw" className="field" type="password" autoComplete="new-password" minLength={10} required value={password} onChange={(e) => setPassword(e.target.value)} /></div><p className="text-sm text-soft">You will be signed out on all other devices.</p><ErrorNote>{a.error}</ErrorNote><button className="btn btn-main w-full" disabled={a.busy}>Save password</button></form></div>;
}
