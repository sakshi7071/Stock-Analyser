"use client";

import { useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { LineChart, Notice, Panel, PageTitle, StateMessage, StatCard, useApiData } from "@/components/ui";
import type { Performance } from "@/lib/api";
import { percent } from "@/lib/api";

const periods = [
  { key: "daily", label: "Daily" },
  { key: "weekly", label: "Weekly" },
  { key: "monthly", label: "Monthly" },
  { key: "yearly", label: "Yearly" },
] as const;
const stockColors = ["#3978e8", "#24a38a", "#f0a33b", "#8b70d6", "#e36f7b", "#4c9fbb"];

function PerformanceContent() {
  const [period, setPeriod] = useState<(typeof periods)[number]["key"]>("monthly");
  const path = `/analytics/performance?period=${period}`;
  const { data, loading, error, reload } = useApiData<Performance>(path);

  return (
    <div className="space-y-6">
      <StateMessage loading={loading} error={error} onRetry={reload} />
      {data && (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <StatCard label="Portfolio return" value={percent(data.portfolio_return_percentage)} detail={`${data.frequency} sample period`} tone={data.portfolio_return_percentage >= 0 ? "positive" : "negative"} icon="↗" />
            <StatCard label="Best performer" value={data.best_performer?.symbol ?? "—"} detail={data.best_performer ? percent(data.best_performer.return_percentage) : "No stock performance available"} tone="positive" icon="↑" />
            <StatCard label="Worst performer" value={data.worst_performer?.symbol ?? "—"} detail={data.worst_performer ? percent(data.worst_performer.return_percentage) : "No stock performance available"} tone="negative" icon="↓" />
          </div>
          <Panel
            title="Historical returns"
            subtitle={`Indexed performance · ${data.frequency.toLowerCase()} sample points`}
            action={<div className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">{periods.map((item) => <button key={item.key} type="button" onClick={() => setPeriod(item.key)} className={`rounded-md px-2.5 py-1.5 text-[10px] font-medium transition sm:px-3 sm:text-[11px] ${period === item.key ? "bg-white text-blue-700 shadow-sm" : "text-slate-500 hover:text-slate-800"}`}>{item.label}</button>)}</div>}
          >
            <LineChart
              dates={data.dates}
              series={[
                { name: "Portfolio", values: data.portfolio_values, color: "#3978e8" },
                ...data.stocks.map((stock, index) => ({ name: stock.symbol, values: stock.values, color: stockColors[(index + 1) % stockColors.length] })),
              ]}
              height={310}
            />
            <p className="mt-4 text-[10px] text-slate-400">Returns are normalized to an index of 100 at the start of the displayed period.</p>
          </Panel>
          <Panel title="Individual stock comparison" subtitle="Return over the selected sample period">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[420px] text-left text-xs">
                <thead><tr className="border-b border-slate-100 text-[10px] uppercase tracking-wide text-slate-400"><th className="pb-3 font-medium">Stock</th><th className="pb-3 text-right font-medium">Return</th><th className="pb-3 text-right font-medium">Relative performance</th></tr></thead>
                <tbody>{data.stocks.map((stock, index) => {
                  const range = Math.max(1, ...data.stocks.map((entry) => Math.abs(entry.return_percentage)));
                  const width = Math.min(100, Math.abs(stock.return_percentage) / range * 100);
                  return <tr key={stock.symbol} className="border-b border-slate-50 last:border-0">
                    <td className="py-3 font-semibold text-slate-700">{stock.symbol}</td>
                    <td className={`py-3 text-right font-semibold tabular-nums ${stock.return_percentage >= 0 ? "text-emerald-600" : "text-rose-600"}`}>{percent(stock.return_percentage)}</td>
                    <td className="py-3 pl-8"><div className="ml-auto h-2 max-w-56 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full" style={{ width: `${width}%`, backgroundColor: stockColors[index % stockColors.length] }} /></div></td>
                  </tr>;
                })}</tbody>
              </table>
            </div>
          </Panel>
          <Notice tone="amber">{data.data_notice}</Notice>
        </>
      )}
    </div>
  );
}

export default function PerformancePage() {
  return <DashboardShell><PageTitle eyebrow="Returns" title="Performance analysis" /><PerformanceContent /></DashboardShell>;
}
