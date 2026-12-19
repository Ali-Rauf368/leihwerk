import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Shell } from "@/components/shell";
import "./globals.css";
export const metadata: Metadata = { title: "Leihwerk: rent construction machines from nearby firms", description: "Rent construction equipment from firms nearby, or earn with machines that stand idle." };
export default function Layout({ children }: { children: ReactNode }) { return <html lang="en"><body><Shell>{children}</Shell></body></html>; }
