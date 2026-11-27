import Link from "next/link";
import type { ReactNode } from "react";

export function AuthPageShell({
  title,
  description,
  children,
  footer,
}: {
  title: string;
  description: string;
  children: ReactNode;
  footer: ReactNode;
}) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f5f7fb] px-4 py-10">
      <div className="w-full max-w-md">
        <Link href="/" className="mb-7 flex items-center justify-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-sm font-bold text-white shadow-lg shadow-blue-950/15">
            SA
          </span>
          <span>
            <span className="block text-[15px] font-semibold tracking-wide text-slate-900">StockAnalyzer</span>
            <span className="mt-0.5 block text-[10px] tracking-wide text-slate-400">PORTFOLIO INTELLIGENCE</span>
          </span>
        </Link>

        <section className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_8px_30px_rgba(15,23,42,0.06)] sm:p-8">
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">{title}</h1>
          <p className="mt-1.5 text-sm leading-6 text-slate-500">{description}</p>
          <div className="mt-6">{children}</div>
        </section>

        <div className="mt-5 text-center text-sm text-slate-500">{footer}</div>
      </div>
    </main>
  );
}
