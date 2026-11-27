"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";

const navigation = [
  { label: "Overview", href: "/", mark: "OV" },
  { label: "Performance", href: "/performance", mark: "PF" },
  { label: "Allocation", href: "/allocation", mark: "AL" },
  { label: "Risk Analysis", href: "/risk-analysis", mark: "RK" },
  { label: "Eigenvalues", href: "/eigenvalues", mark: "EV" },
  { label: "Stock Management", href: "/stock-management", mark: "ST" },
  { label: "Optimization", href: "/optimization", mark: "OP" },
  { label: "Reports", href: "/reports", mark: "RP" },
  { label: "Account", href: "/account", mark: "AC" },
];

function Sidebar({
  onNavigate,
  mobile = false,
}: {
  onNavigate?: () => void;
  mobile?: boolean;
}) {
  const pathname = usePathname();

  return (
    <aside className={`flex h-full flex-col bg-[#101b2d] text-slate-300 ${mobile ? "w-full" : "w-[252px] shrink-0"}`}>
      <Link href="/" className="flex items-center gap-3 px-6 py-7" onClick={onNavigate}>
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-500 text-sm font-bold text-white shadow-lg shadow-blue-950/30">
          SA
        </span>
        <span>
          <span className="block text-[15px] font-semibold tracking-wide text-white">StockAnalyzer</span>
          <span className="mt-0.5 block text-[11px] text-slate-400">PORTFOLIO INTELLIGENCE</span>
        </span>
      </Link>

      <p className="px-6 pb-3 pt-5 text-[10px] font-semibold uppercase tracking-[0.17em] text-slate-500">
        Workspace
      </p>
      <nav className="space-y-1 px-3" aria-label="Main navigation">
        {navigation.map((item) => {
          const active = pathname === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-[13px] transition ${
                active
                  ? "bg-blue-500/15 font-semibold text-blue-300 ring-1 ring-inset ring-blue-400/15"
                  : "text-slate-400 hover:bg-white/5 hover:text-slate-100"
              }`}
            >
              <span className={`flex h-7 w-7 items-center justify-center rounded-md text-[9px] font-bold tracking-wide ${active ? "bg-blue-400/15 text-blue-300" : "bg-white/5 text-slate-500"}`}>
                {item.mark}
              </span>
              {item.label}
              {active && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-blue-400" />}
            </Link>
          );
        })}
      </nav>

      <div className="mt-auto border-t border-white/[0.07] px-5 py-5">
        <div className="rounded-lg border border-white/[0.07] bg-white/[0.03] p-3">
          <p className="text-[11px] font-medium text-slate-300">Sample workspace</p>
          <p className="mt-1 text-[10px] leading-relaxed text-slate-500">Market prices and history are illustrative, not live.</p>
        </div>
        <p className="mt-4 text-[10px] text-slate-600">StockAnalyzer · Portfolio risk</p>
      </div>
    </aside>
  );
}

const titles: Record<string, { title: string; description: string }> = {
  "/": { title: "Overview", description: "A clear view of your portfolio, performance, and risk." },
  "/performance": { title: "Performance", description: "Explore historical returns across your holdings." },
  "/allocation": { title: "Allocation", description: "Understand how your portfolio is distributed." },
  "/risk-analysis": { title: "Risk Analysis", description: "Measure portfolio exposure and downside risk." },
  "/eigenvalues": { title: "Eigenvalues", description: "Explore the principal components of portfolio risk." },
  "/stock-management": { title: "Stock Management", description: "Add, update, and review portfolio holdings." },
  "/optimization": { title: "Optimization", description: "Compare estimated long-only portfolio allocations." },
  "/reports": { title: "Reports", description: "Review and export portfolio analytics." },
  "/account": { title: "My account", description: "View your profile and manage your session." },
};

export function DashboardShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const page = titles[pathname] ?? titles["/"];

  return (
    <div className="min-h-screen bg-[#f5f7fb] text-slate-900">
      <div className="fixed inset-y-0 left-0 z-30 hidden lg:block">
        <Sidebar />
      </div>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            type="button"
            className="absolute inset-0 bg-slate-950/50"
            aria-label="Close navigation"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative h-full w-[min(290px,84vw)] shadow-2xl">
            <Sidebar mobile onNavigate={() => setMobileOpen(false)} />
            <button type="button" className="absolute right-3 top-4 rounded-md px-2 py-1 text-sm text-slate-400 hover:bg-white/10" onClick={() => setMobileOpen(false)} aria-label="Close menu">
              Close
            </button>
          </div>
        </div>
      )}

      <div className="min-h-screen lg:pl-[252px]">
        <header className="sticky top-0 z-20 border-b border-slate-200/80 bg-white/90 backdrop-blur">
          <div className="mx-auto flex min-h-[72px] max-w-[1500px] items-center justify-between gap-4 px-5 sm:px-8">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                aria-label="Open navigation"
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 lg:hidden"
              >
                <span className="text-lg leading-none">☰</span>
              </button>
              <div>
                <p className="text-[11px] font-medium text-slate-400">Portfolio / <span className="text-slate-500">{page.title}</span></p>
                <h1 className="mt-0.5 text-base font-semibold tracking-tight text-slate-900 sm:text-lg">{page.title}</h1>
              </div>
            </div>
            <div className="flex items-center gap-2 rounded-full border border-amber-200/80 bg-amber-50 px-3 py-1.5 text-[10px] font-medium text-amber-800 sm:text-[11px]">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
              <span className="hidden sm:inline">Sample data · not live</span>
              <span className="sm:hidden">Sample data</span>
            </div>
          </div>
        </header>
        <main className="mx-auto max-w-[1500px] px-5 py-7 sm:px-8 sm:py-9">
          <div className="mb-7">
            <p className="text-sm leading-6 text-slate-500">{page.description}</p>
          </div>
          {children}
          <footer className="mt-10 border-t border-slate-200 pt-5 text-[11px] leading-relaxed text-slate-400">
            Illustrative sample holdings and simulated market history. Not investment advice.
          </footer>
        </main>
      </div>
    </div>
  );
}
