"use client";

import { useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { DonutChart, Notice, Panel, PageTitle, StateMessage, StatCard, useApiData } from "@/components/ui";
import type { Allocation } from "@/lib/api";
import { money, percent } from "@/lib/api";

const colors = ["#3978e8", "#24a38a", "#f0a33b", "#8b70d6", "#e36f7b", "#4c9fbb", "#9aa9bd"];

function AllocationContent() {
  const { data, loading, error, reload } = useApiData<Allocation>("/analytics/allocation");
  const [view, setView] = useState<"holdings" | "sectors">("holdings");
  const chartItems = data ? (view === "holdings"
    ? data.holdings.map((holding) => ({ name: holding.symbol, value: holding.current_value }))
    : data.sectors.map((sector) => ({ name: sector.sector, value: sector.value }))) : [];

  return (
    <div className="space-y-6">
      <StateMessage loading={loading} error={error} onRetry={reload} />
      {data && (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <StatCard label="Current portfolio value" value={money(data.total_value)} detail="Sum of current sample holding values" tone="blue" icon="Σ" />
            <StatCard label="Number of holdings" value={String(data.holdings.length)} detail="Stocks in this portfolio" icon="ST" />
            <StatCard label="Sectors represented" value={String(data.sectors.length)} detail="Grouped by company sector" icon="SC" />
          </div>
          <div className="grid gap-5 xl:grid-cols-[0.9fr_1.4fr]">
            <Panel title="Investment distribution" subtitle="Share of total portfolio value">
              <div className="mb-5 flex justify-center">
                <div className="inline-flex rounded-lg bg-slate-100 p-1">
                  {(["holdings", "sectors"] as const).map((option) => <button type="button" key={option} onClick={() => setView(option)} className={`rounded-md px-3 py-1.5 text-[11px] font-medium capitalize ${view === option ? "bg-white text-blue-700 shadow-sm" : "text-slate-500"}`}>{option}</button>)}
                </div>
              </div>
              <DonutChart items={chartItems.map((item, index) => ({ ...item, color: colors[index % colors.length] }))} />
              <div className="mt-5 space-y-3">
                {chartItems.map((item, index) => <div key={item.name} className="flex items-center justify-between gap-3 text-xs">
                  <span className="flex min-w-0 items-center gap-2 text-slate-600"><i className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: colors[index % colors.length] }} /><span className="truncate">{item.name}</span></span>
                  <span className="shrink-0 font-medium text-slate-800">{percent(data.total_value ? item.value / data.total_value * 100 : 0, 1)}</span>
                </div>)}
              </div>
            </Panel>
            <Panel title={view === "holdings" ? "Stock-wise allocation" : "Sector-wise allocation"} subtitle="Value, portfolio share, and investment basis">
              <div className="overflow-x-auto">
                {view === "holdings" ? (
                  <table className="w-full min-w-[570px] text-left text-xs">
                    <thead><tr className="border-b border-slate-100 text-[10px] uppercase tracking-wide text-slate-400"><th className="pb-3 font-medium">Holding</th><th className="pb-3 text-right font-medium">Invested</th><th className="pb-3 text-right font-medium">Current value</th><th className="pb-3 text-right font-medium">Allocation</th></tr></thead>
                    <tbody>{data.holdings.map((holding) => <tr key={holding.symbol} className="border-b border-slate-50 last:border-0">
                      <td className="py-3"><span className="font-semibold text-slate-700">{holding.symbol}</span><span className="mt-0.5 block text-[10px] text-slate-400">{holding.sector}</span></td>
                      <td className="py-3 text-right tabular-nums text-slate-500">{money(holding.investment)}</td>
                      <td className="py-3 text-right font-medium tabular-nums text-slate-700">{money(holding.current_value)}</td>
                      <td className="py-3 text-right font-medium tabular-nums text-blue-700">{percent(holding.allocation_percentage ?? 0, 1)}</td>
                    </tr>)}</tbody>
                  </table>
                ) : (
                  <table className="w-full min-w-[420px] text-left text-xs">
                    <thead><tr className="border-b border-slate-100 text-[10px] uppercase tracking-wide text-slate-400"><th className="pb-3 font-medium">Sector</th><th className="pb-3 text-right font-medium">Value</th><th className="pb-3 text-right font-medium">Allocation</th></tr></thead>
                    <tbody>{data.sectors.map((sector) => <tr key={sector.sector} className="border-b border-slate-50 last:border-0"><td className="py-3 font-medium text-slate-700">{sector.sector}</td><td className="py-3 text-right tabular-nums text-slate-600">{money(sector.value)}</td><td className="py-3 text-right font-medium tabular-nums text-blue-700">{percent(sector.allocation_percentage, 1)}</td></tr>)}</tbody>
                  </table>
                )}
              </div>
            </Panel>
          </div>
          <Notice tone="amber">{data.data_notice}</Notice>
        </>
      )}
    </div>
  );
}

export default function AllocationPage() {
  return <DashboardShell><PageTitle eyebrow="Portfolio mix" title="Asset allocation" /><AllocationContent /></DashboardShell>;
}
