"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ErrorNote } from "@/components/ui";
import { api, useApi } from "@/lib/api";
interface Turn { role: "user" | "assistant"; text: string; data?: any }
export function Chat({ path, label, action, busyText, examples, extra }: { path: string; label: string; action: string; busyText: string; examples: string[]; extra?: (data: any) => ReactNode }) {
  const [turns, setTurns] = useState<Turn[]>([]), [text, setText] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState(""), { data: meta } = useApi("/meta"), end = useRef<HTMLDivElement>(null), off = meta?.ai === false;
  useEffect(() => { if (turns.length) end.current?.scrollIntoView({ block: "nearest" }); }, [turns, busy]);
  const send = async (q: string) => {
    q = q.trim(); if (!q || busy) return;
    const before = turns, next: Turn[] = [...turns, { role: "user", text: q }];
    setTurns(next); setText(""); setBusy(true); setError("");
    // Recent turns are enough context; the first one sent must be the user's.
    let sent = next.slice(-15); if (sent[0]!.role !== "user") sent = sent.slice(1);
    try { const data = await api(path, { messages: sent.map(({ role, text }) => ({ role, text: text.slice(0, 4000) })) }); setTurns([...next, { role: "assistant", text: data.reply, data }]); }
    catch (e) { setTurns(before); setText(q); setError((e as Error).message); } finally { setBusy(false); }
  };
  return <div className="card p-4"><div className="space-y-5" aria-live="polite">
    {turns.map((t, i) => t.role === "user" ? <p key={i} className="ml-auto w-fit max-w-[85%] whitespace-pre-line rounded-lg bg-page px-4 py-2">{t.text}</p> : <div key={i} className="space-y-3"><p className="max-w-prose whitespace-pre-line">{t.text}</p>{extra?.(t.data)}</div>)}
    {busy && <p className="text-sm text-soft">{busyText}</p>}<div ref={end} /></div>
    {!turns.length && !busy && <div className="mb-4 flex flex-wrap gap-2">{examples.map((e) => <button key={e} className="btn text-left font-normal" disabled={off} onClick={() => send(e)}>{e}</button>)}</div>}
    <form className="mt-4 space-y-2" onSubmit={(e) => { e.preventDefault(); void send(text); }}><label className="label" htmlFor="chat">{label}</label><textarea id="chat" className="field" rows={2} maxLength={4000} disabled={off} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(text); } }} />
      {off && <p className="text-sm text-soft">The AI features are not set up on this server yet.</p>}<ErrorNote>{error}</ErrorNote>
      <div className="flex gap-3"><button className="btn btn-main" disabled={busy || off || !text.trim()}>{action}</button>{!!turns.length && <button type="button" className="btn" disabled={busy} onClick={() => { setTurns([]); setError(""); }}>Start over</button>}</div></form></div>;
}
