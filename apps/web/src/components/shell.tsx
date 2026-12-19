"use client";
import clsx from "clsx";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, type ReactNode } from "react";
import { api, useApi } from "@/lib/api";

export interface Me { name: string; email: string; org: string; org_id: string; city: string; plan: "free" | "pro" | "fleet"; next_plan: string | null; period_end: string | null; is_admin: boolean; role: "manager" | "dispatcher" | "viewer"; todo: number }
const Ctx = createContext<{ me?: Me; ready: boolean; reload: () => Promise<void> }>({ ready: false, reload: async () => {} });
export const useMe = () => useContext(Ctx);

export function Shell({ children }: { children: ReactNode }) {
  const { data, error, reload } = useApi<Me>("/me"), path = usePathname();
  useEffect(() => { void reload(); }, [path, reload]);
  const links = [["/search", "Find machines"], ...(data ? [["/planner", "Job planner"], ["/bookings", "Bookings"], ["/fleet", "My fleet"], ["/earnings", "Earnings & plan"]] : []), ...(data?.is_admin ? [["/business", "Business"]] : [])];
  return <Ctx.Provider value={{ me: data, ready: !!data || !!error, reload }}>
    <header className="border-b border-line bg-card">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
        <Link href="/" className="font-display text-xl font-bold tracking-tight"><span className="mr-2 inline-block h-4 w-4 translate-y-0.5 bg-brand" aria-hidden />Leihwerk</Link>
        <nav aria-label="Main" className="order-last -mx-1 flex w-full gap-1 overflow-x-auto md:order-none md:w-auto md:flex-1">
          {links.map(([h, l]) => <Link key={h} href={h!} aria-current={path.startsWith(h!) ? "page" : undefined} className={clsx("whitespace-nowrap rounded px-3 py-1.5 text-sm font-medium", path.startsWith(h!) ? "bg-page" : "text-soft hover:text-ink")}>{l}{h === "/bookings" && !!data?.todo && <span className="ml-1.5 rounded bg-brand px-1.5 text-xs font-bold text-[#191919]" title="Waiting for you">{data.todo}</span>}</Link>)}
        </nav>
        <div className="ml-auto flex items-center gap-3 text-sm">
          {data ? <><Link href="/settings" className="max-w-40 truncate text-soft hover:text-ink hover:underline" title="Company settings">{data.org}</Link><button className="btn py-1.5" onClick={async () => { await api("/logout", {}).catch(() => {}); location.href = "/"; }}>Sign out</button></>
            : error && <><Link className="font-medium hover:underline" href="/login">Sign in</Link><Link className="btn btn-main py-1.5" href="/signup">Create account</Link></>}
        </div>
      </div>
    </header>
    <main className="mx-auto max-w-6xl px-4 py-8">{children}</main>
  </Ctx.Provider>;
}
