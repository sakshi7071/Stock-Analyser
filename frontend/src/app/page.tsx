"use client";

import type { Allocation, Performance, Portfolio, RiskAnalysis } from "@/lib/api";
import { money, percent } from "@/lib/api";
import { useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { DonutChart, LineChart, Notice, Panel, PageTitle, StateMessage, StatCard, useApiData } from "@/components/ui";

const colors = ["#3978e8", "#24a38a", "#f0a33b", "#8b70d6", "#e36f7b", "#4c9fbb"];

function OverviewContent() {
  const [refresh, setRefresh] = useState(0);
  const portfolio = useApiData<Portfolio>("/portfolio", refresh);
  const performance = useApiData<Performance>("/analytics/performance?period=monthly", refresh);
  const allocation = useApiData<Allocation>("/analytics/allocation", refresh);
  const risk = useApiData<RiskAnalysis>("/analytics/risk", refresh);
  const error = portfolio.error || performance.error || allocation.error || risk.error;
  const loading = portfolio.loading || performance.loading || allocation.loading || risk.loading;
  const retry = () => setRefresh((current) => current + 1);
  const data = portfolio.data;

  return (
    <div className="space-y-7">
      {error || loading ? <StateMessage loading={loading} error={error} onRetry={retry} /> : null}
      {data && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Portfolio value" value={money(data.portfolio_value)} detail="Based on current sample prices" icon="PV" tone="blue" />
            <StatCard label="Total investment" value={money(data.investment)} detail={`${data.holdings.length} holdings`} icon="IN" />
            <StatCard label="Total profit / loss" value={`${data.profit_loss >= 0 ? "+" : ""}${money(data.profit_loss)}`} detail={percent(data.profit_loss_percentage)} tone={data.profit_loss >= 0 ? "positive" : "negative"} icon="P/L" />
            <StatCard label="Annualized volatility" value={risk.data ? percent(risk.data.volatility * 100) : "—"} detail="Estimated from simulated daily returns" icon="σ" />
          </div>
          <div className="grid gap-5 xl:grid-cols-[1.65fr_1fr]">
            <Panel title="Portfolio performance" subtitle="Indexed sample portfolio value · monthly view">
              {performance.data ? (
                <LineChart dates={performance.data.dates} series={[{ name: "Portfolio", values: performance.data.portfolio_values, color: "#3978e8" }]} />
              ) : <p className="py-12 text-center text-sm text-slate-400">{performance.error || "Loading performance…"}</p>}
              <p className="mt-4 text-[10px] text-slate-400">Illustrative simulated historical returns · indexed to 100</p>
            </Panel>
            <Panel title="Risk snapshot" subtitle="Portfolio-wide indicators from simulated returns">
              {risk.data ? (
                <div className="space-y-4">
                  {[
                    ["Annualized variance", risk.data.portfolio_variance.toFixed(5)],
                    ["Standard deviation", percent(risk.data.standard_deviation * 100)],
                    ["Daily 95% VaR", money(risk.data.value_at_risk.daily_amount)],
                  ].map(([label, value]) => (
                    <div key={label} className="flex items-center justify-between border-b border-slate-100 pb-3 last:border-0 last:pb-0">
                      <span className="text-xs text-slate-500">{label}</span><span className="text-sm font-semibold tabular-nums text-slate-800">{value}</span>
                    </div>
                  ))}
                  <p className="rounded-lg bg-slate-50 p-3 text-[11px] leading-relaxed text-slate-500">{risk.data.interpretation}</p>
                </div>
              ) : <p className="py-8 text-center text-sm text-slate-400">{risk.error || "Loading risk metrics…"}</p>}
            </Panel>
          </div>
          <div className="grid gap-5 xl:grid-cols-[1fr_1.65fr]">
            <Panel title="Portfolio allocation" subtitle="Current value by holding">
              {allocation.data ? (
                <div className="flex flex-col items-center gap-5 sm:flex-row sm:justify-between">
                  <DonutChart items={allocation.data.holdings.map((holding, index) => ({ name: holding.symbol, value: holding.current_value, color: colors[index % colors.length] }))} />
                  <div className="w-full space-y-3">
                    {allocation.data.holdings.map((holding, index) => (
                      <div key={holding.symbol} className="flex items-center justify-between gap-3 text-xs">
                        <span className="flex items-center gap-2 text-slate-600"><i className="h-2 w-2 rounded-sm" style={{ backgroundColor: colors[index % colors.length] }} />{holding.symbol}</span>
                        <span className="font-medium text-slate-800">{percent(holding.allocation_percentage ?? 0, 1)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : <p className="py-8 text-center text-sm text-slate-400">{allocation.error || "Loading allocation…"}</p>}
            </Panel>
            <Panel title="Top holdings" subtitle="Largest positions by current value">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[450px] text-left text-xs">
                  <thead><tr className="border-b border-slate-100 text-[10px] uppercase tracking-wide text-slate-400"><th className="pb-3 font-medium">Holding</th><th className="pb-3 text-right font-medium">Quantity</th><th className="pb-3 text-right font-medium">Value</th><th className="pb-3 text-right font-medium">Return</th></tr></thead>
                  <tbody>{[...data.holdings].sort((a, b) => b.current_value - a.current_value).map((holding) => (
                    <tr key={holding.symbol} className="border-b border-slate-50 last:border-0">
                      <td className="py-3"><span className="font-semibold text-slate-800">{holding.symbol}</span><span className="mt-0.5 block max-w-[190px] truncate text-[10px] text-slate-400">{holding.company_name}</span></td>
                      <td className="py-3 text-right tabular-nums text-slate-600">{holding.quantity.toLocaleString("en-IN")}</td>
                      <td className="py-3 text-right font-medium tabular-nums text-slate-700">{money(holding.current_value)}</td>
                      <td className={`py-3 text-right font-medium tabular-nums ${holding.profit_loss >= 0 ? "text-emerald-600" : "text-rose-600"}`}>{percent(holding.profit_loss_percentage)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            </Panel>
          </div>
          <Notice tone="amber">{data.data_notice}</Notice>
        </>
      )}
    </div>
  );
}

export default function OverviewPage() {
  return <DashboardShell><PageTitle eyebrow="Portfolio dashboard" title="At a glance" /><OverviewContent /></DashboardShell>;
}
