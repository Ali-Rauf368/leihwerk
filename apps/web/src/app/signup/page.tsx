"use client";
import { ErrorNote, useAction } from "@/components/ui";
import { api, useApi } from "@/lib/api";
export default function Signup() {
  const { data: meta } = useApi("/meta"), a = useAction();
  const f = (id: string, label: string, p: object = {}) => <div><label className="label" htmlFor={id}>{label}</label><input id={id} name={id} className="field" required {...p} /></div>;
  return <div className="mx-auto max-w-sm space-y-6"><h1 className="title">Create your account</h1>
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); const v = Object.fromEntries(new FormData(e.currentTarget)); void a.run(async () => { await api("/signup", v); location.href = "/search"; }); }}>
      {f("company", "Company", { autoComplete: "organization", minLength: 2 })}
      <div><label className="label" htmlFor="city">City</label><select id="city" name="city" className="field" required defaultValue="Köln">{(meta?.cities ?? ["Köln"]).map((c: string) => <option key={c}>{c}</option>)}</select></div>
      {f("name", "Your name", { autoComplete: "name", minLength: 2 })}{f("email", "Email", { type: "email", autoComplete: "email" })}{f("password", "Password (at least 10 characters)", { type: "password", autoComplete: "new-password", minLength: 10 })}
      <ErrorNote>{a.error}</ErrorNote><button className="btn btn-main w-full" disabled={a.busy}>Create account</button></form></div>;
}
