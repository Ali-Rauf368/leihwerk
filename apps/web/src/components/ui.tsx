"use client";
import clsx from "clsx";
import { Container, Forklift, Layers, PlugZap, Shovel, Tractor, Truck, Waves } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";

const ICONS: Record<string, typeof Truck> = { excavator: Shovel, lift: Forklift, loader: Tractor, compactor: Waves, generator: PlugZap, scaffold: Layers, concrete: Container, trailer: Truck };
export function MachineIcon({ category, className }: { category: string; className?: string }) { const I = ICONS[category] ?? Truck; return <I aria-hidden className={className} strokeWidth={1.5} />; }

const STATUS: Record<string, [string, string]> = {
  requested: ["Waiting for approval", "bg-brand text-[#191919]"], confirmed: ["Confirmed", "border border-good text-good"], active: ["On site", "bg-ink text-page"], returned: ["Inspection", "border border-ink"],
  claimed: ["Damage claim", "border border-bad text-bad"], completed: ["Completed", "border border-line text-soft"], declined: ["Declined", "border border-line text-soft"], expired: ["Expired", "border border-line text-soft"], cancelled: ["Cancelled", "border border-line text-soft"],
};
export const Status = ({ s }: { s: string }) => <span className={clsx("inline-block whitespace-nowrap rounded px-2 py-0.5 text-xs font-semibold", STATUS[s]?.[1])}>{STATUS[s]?.[0] ?? s}</span>;
export const ErrorNote = ({ children }: { children?: ReactNode }) => children ? <p role="alert" className="rounded-md border border-bad px-3 py-2 text-sm text-bad">{children}</p> : null;
export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => <div className="card px-6 py-12 text-center"><p className="font-semibold">{title}</p><div className="mt-1 text-sm text-soft">{children}</div></div>;
export function Load({ error, children }: { error?: Error & { status?: number }; children?: ReactNode }) {
  if (!error) return <p className="py-16 text-center text-sm text-soft" role="status">{children ?? "Loading…"}</p>;
  if (error.status === 401) return <Empty title="Please sign in to see this page"><Link className="btn btn-main mt-4" href="/login">Sign in</Link></Empty>;
  return <Empty title="This page could not be loaded">{error.message}</Empty>;
}
export function Figure({ label, value, note }: { label: string; value: string; note?: string }) { return <div className="p-4"><p className="text-sm text-soft">{label}</p><p className="num mt-1 text-2xl font-semibold">{value}</p>{note && <p className="mt-0.5 text-xs text-soft">{note}</p>}</div>; }
export function Row({ k, v, strong }: { k: ReactNode; v: ReactNode; strong?: boolean }) { return <div className={clsx("flex justify-between gap-4 py-1.5 text-sm", strong && "border-t border-line pt-2.5 font-semibold")}><dt className={strong ? "" : "text-soft"}>{k}</dt><dd className="num text-right">{v}</dd></div>; }
/** Runs one request at a time and keeps its error next to the button that caused it. */
export function useAction() {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const run = async (fn: () => Promise<unknown>) => { if (busy) return; setBusy(true); setError(""); try { await fn(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };
  return { busy, error, run };
}
/** Accepts "145", "145.50" or "145,50" and returns cents. */
export const toCents = (s: string): number | null => /^\d{1,7}([.,]\d{1,2})?$/.test(s.trim()) ? Math.round(Number(s.trim().replace(",", ".")) * 100) : null;
