"use client";
import { useCallback, useEffect, useRef, useState } from "react";

export async function api<T = any>(path: string, body?: unknown, method = body === undefined ? "GET" : "POST"): Promise<T> {
  let res: Response;
  try { res = await fetch(`/api${path}`, { method, headers: body === undefined ? {} : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }); }
  catch { throw new Error("No connection to the server. Check your network and try again."); }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(data?.error ?? "The server is not responding. Please try again."), { status: res.status });
  return data as T;
}
/** Shrinks a photo in the browser. Re-encoding also removes the location stored in phone photos. */
export async function shrink(file: File, size = 1600): Promise<Blob> {
  let img: ImageBitmap;
  try { img = await createImageBitmap(file); } catch { throw new Error("This file can't be read as a photo. Use a JPEG, PNG or WebP image."); }
  const k = Math.min(1, size / Math.max(img.width, img.height)), c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
  const ctx = c.getContext("2d")!; ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0, c.width, c.height); img.close();
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("The photo could not be prepared."))), "image/jpeg", 0.85));
}
export async function upload(path: string, file: File) {
  const blob = await shrink(file);
  let res: Response; try { res = await fetch(`/api${path}`, { method: "POST", headers: { "content-type": "image/jpeg" }, body: blob }); } catch { throw new Error("No connection to the server. Check your network and try again."); }
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? "The upload failed. Please try again.");
}
export function useApi<T = any>(path: string | null) {
  const [s, set] = useState<{ data?: T; error?: Error & { status?: number }; path?: string | null }>({});
  const latest = useRef(0);
  const reload = useCallback(async () => {
    if (!path) return;
    const n = ++latest.current; // only the newest answer counts
    try { const data = await api<T>(path); if (n === latest.current) set({ data, path }); } catch (e) { if (n === latest.current) set({ error: e as Error, path }); }
  }, [path]);
  useEffect(() => { void reload(); }, [reload]);
  return { ...s, stale: s.path !== path, reload };
}
/** Reloads when something changes on the server, and after a dropped connection comes back. */
export function useLive(onChange: () => void) {
  const cb = useRef(onChange); cb.current = onChange;
  useEffect(() => {
    const es = new EventSource("/api/live"); let opened = false;
    es.onmessage = () => cb.current();
    es.onopen = () => { if (opened) cb.current(); opened = true; };
    return () => es.close();
  }, []);
}
export const eur = (c: number, digits = 2) => new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR", minimumFractionDigits: digits, maximumFractionDigits: digits }).format(c / 100);
export const eurK = (c: number) => new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR", notation: "compact", maximumFractionDigits: 1 }).format(c / 100);
export const pct = (x: number, d = 1) => `${(x * 100).toFixed(d)}%`;
export const dayFmt = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const timeFmt = (d: string) => new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" });
export const CATEGORY: Record<string, string> = { excavator: "Excavators", lift: "Lifts", loader: "Loaders", compactor: "Compactors", generator: "Generators", scaffold: "Scaffolding", concrete: "Concrete", trailer: "Trailers" };
